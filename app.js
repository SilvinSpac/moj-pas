'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const nf = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');
const toNum = s => parseFloat(String(s).replace(',', '.'));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hms = s => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/* ---------- záznam a hlásenia ---------- */
const logs = [];
function log(t) {
  logs.push(new Date().toLocaleTimeString('sk') + ' ' + t);
  if (logs.length > 300) logs.shift();
  if (!$('t-set').hidden) $('log').textContent = logs.slice().reverse().join('\n');
}
const hex = dv => [...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)].map(b => b.toString(16).padStart(2, '0')).join(' ');
function msg(t, bad) { $('msg').hidden = !t; $('msg').textContent = t || ''; $('msg').className = bad ? 'bad' : ''; if (t) log(t); }
let audio;
function beep(f = 880) {
  try {
    audio ??= new AudioContext(); audio.resume();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; g.gain.value = .2; o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + .18);
  } catch {}
}
function say(t) {
  beep();
  if (!set.voice || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t); u.lang = 'sk-SK'; speechSynthesis.speak(u);
}

/* ---------- dáta ---------- */
const set = Object.assign({ age: null, max: null, limit: 10, voice: true, control: false }, load('set', {}));
const S = (name, min, speed, incl = 0) => ({ name, dur: Math.round(min * 60), speed, incl });
const rep = (n, ...a) => Array.from({ length: n }, () => a.map(x => ({ ...x }))).flat();
const PRESETS = [
  { id: 'p1', name: 'Ľahká chôdza', steps: [S('Rozohriatie', 3, 3), S('Chôdza', 14, 4.5), S('Vychladnutie', 3, 3)] },
  { id: 'p2', name: 'Chôdza a beh', steps: [S('Rozohriatie', 5, 4.5), ...rep(6, S('Beh', 1, 7), S('Chôdza', 2, 4.5)), S('Vychladnutie', 4, 3.5)] },
  { id: 'p3', name: 'Rovnomerný beh', steps: [S('Rozohriatie', 5, 5), S('Beh', 20, 7.5), S('Vychladnutie', 5, 4)] },
  { id: 'p4', name: 'Intervaly 1 : 1', steps: [S('Rozohriatie', 5, 5), ...rep(8, S('Rýchlo', 1, 9.5), S('Voľne', 1, 5.5)), S('Vychladnutie', 4, 4)] },
  { id: 'p5', name: 'Pyramída', steps: [S('Rozohriatie', 4, 5), S('Stupeň 1', 2, 6.5), S('Stupeň 2', 2, 7.5), S('Stupeň 3', 2, 8.5), S('Vrchol', 2, 9.5), S('Stupeň 3', 2, 8.5), S('Stupeň 2', 2, 7.5), S('Stupeň 1', 2, 6.5), S('Vychladnutie', 4, 4)] },
  { id: 'p6', name: 'Kopce (sklon)', steps: [S('Rozohriatie', 5, 4.5), ...rep(5, S('Do kopca', 2, 5, 6), S('Rovina', 2, 5, 0)), S('Vychladnutie', 4, 3.5)] },
];
let mine = load('plans', []), hist = load('hist', []);
const total = p => p.steps.reduce((a, s) => a + s.dur, 0);

/* ---------- FTMS protokol ---------- */
function parseTreadmill(dv) {
  const f = dv.getUint16(0, true), r = {};
  let i = 2;
  const u8 = () => dv.getUint8(i++), u16 = () => { i += 2; return dv.getUint16(i - 2, true); }, s16 = () => { i += 2; return dv.getInt16(i - 2, true); };
  try {
    if (!(f & 1)) r.speed = u16() / 100;
    if (f & 2) u16();
    if (f & 4) { r.dist = u16() + u8() * 65536; }
    if (f & 8) { r.incl = s16() / 10; s16(); }
    if (f & 16) { u16(); u16(); }
    if (f & 32) u8();
    if (f & 64) u8();
    if (f & 128) { r.kcal = u16(); u16(); u8(); }
    if (f & 256) r.hr = u8();
  } catch { /* skrátený paket: platí, čo sa stihlo prečítať */ }
  return r;
}
function parseHr(dv) { return dv.getUint8(0) & 1 ? dv.getUint16(1, true) : dv.getUint8(1); }
const le16 = v => [v & 255, (v >> 8) & 255];
const RES = { 1: 'OK', 2: 'nepodporované', 3: 'zlá hodnota', 4: 'zlyhalo', 5: 'ovládanie nepovolené' };

/* Spoločná časť skutočného aj ukážkového pásu. Podtrieda dodá write(). */
class Treadmill {
  constructor() { this.speed = 0; this.incl = 0; this.range = { min: 0.8, max: 20, inc: 0.1 }; this.iRange = null; this.chain = Promise.resolve(); this.epoch = 0; this.live = true; }
  /* Príkazy idú po jednom. urgent (STOP) zahodí čakajúce a neodkladne ide na rad. */
  cmd(bytes, urgent) {
    if (urgent) { this.epoch++; this.waiter?.(-1); }
    const e = this.epoch;
    const p = this.chain.then(async () => {
      if (e !== this.epoch) return -1;
      const reply = new Promise(res => { this.waiter = res; this.waitOp = bytes[0]; setTimeout(res, 3000, 0); });
      await this.write(new Uint8Array(bytes));
      const r = await reply;
      log(`→ ${bytes.map(b => b.toString(16).padStart(2, '0')).join(' ')} : ${RES[r] || (r === -1 ? 'zrušené' : 'bez odpovede')}`);
      return r;
    }).catch(err => { log('Príkaz zlyhal: ' + err.message); return 0; });
    this.chain = p;
    return p;
  }
  onReply(dv) { if (dv.byteLength >= 3 && dv.getUint8(0) === 0x80 && dv.getUint8(1) === this.waitOp) this.waiter?.(dv.getUint8(2)); }
  onData(dv) {
    const d = parseTreadmill(dv);
    if (d.incl !== undefined) this.incl = d.incl;
    if (d.dist !== undefined) {
      if (this.lastDist !== undefined && d.dist > this.lastDist && run.state === 'running') run.dist += d.dist - this.lastDist;
      this.lastDist = d.dist;
    }
    if (d.speed !== undefined) { this.speed = d.speed; onSpeed(); }
    tick();
  }
  onStatus(dv) {
    const op = dv.getUint8(0); log('Stav pásu: ' + hex(dv));
    if (op === 3) beltStopped('Bezpečnostný kľúč zastavil pás.');
    else if (op === 2) beltStopped('Pás bol zastavený.');
    else if (op === 0xff) { run.hold = true; msg('Pás odobral aplikácii ovládanie. Tréning pokračuje len s pokynmi.'); }
  }
}
class BleTreadmill extends Treadmill {
  async connect(dev) {
    this.dev = dev; this.name = dev.name || 'Pás';
    const srv = await dev.gatt.connect(), svc = await srv.getPrimaryService(0x1826);
    const read = async u => { try { const v = await (await svc.getCharacteristic(u)).readValue(); log(u.toString(16) + ' = ' + hex(v)); return v; } catch (e) { log(u.toString(16) + ': ' + e.message); } };
    await read(0x2acc);
    const r = await read(0x2ad4);
    if (r?.byteLength >= 6 && r.getUint16(2, true) > 0) this.range = { min: r.getUint16(0, true) / 100, max: r.getUint16(2, true) / 100, inc: r.getUint16(4, true) / 100 || 0.1 };
    const q = await read(0x2ad5);
    if (q?.byteLength >= 6 && q.getInt16(2, true) > 0) this.iRange = { min: q.getInt16(0, true) / 10, max: q.getInt16(2, true) / 10, inc: q.getUint16(4, true) / 10 || 1 };
    const sub = async (u, fn) => { const c = await svc.getCharacteristic(u); c.addEventListener('characteristicvaluechanged', e => { if (this.live) fn(e.target.value); }); await c.startNotifications(); return c; };
    let n = 0;
    await sub(0x2acd, dv => { if (n++ % 30 === 0) log('Dáta: ' + hex(dv)); this.onData(dv); });
    try { await sub(0x2ada, dv => this.onStatus(dv)); } catch (e) { log('2ada: ' + e.message); }
    try { this.cp = await sub(0x2ad9, dv => this.onReply(dv)); } catch (e) { log('2ad9: ' + e.message); }
  }
  write(b) { if (!this.cp) throw Error('pás nemá ovládanie'); return this.cp.writeValueWithResponse(b); }
  get canCtl() { return !!this.cp && set.control; }
  close() { this.live = false; this.dev.gatt.disconnect(); }
}
/* Ukážka: hovorí rovnakými bajtmi ako skutočný pás. */
class DemoTreadmill extends Treadmill {
  constructor() {
    super(); this.name = 'Ukážka'; this.demo = true; this.canCtl = true; this.t = 0; this.v = 0; this.m = 0; this.inc = 0;
    this.iRange = { min: 0, max: 12, inc: 1 };
    this.timer = setInterval(() => {
      this.v = Math.abs(this.t - this.v) < .4 ? this.t : this.v + Math.sign(this.t - this.v) * .4;
      this.m += this.v / 3.6 * .5 * FAST;
      const d = new DataView(new ArrayBuffer(11));
      d.setUint16(0, 0x0c, true); d.setUint16(2, Math.round(this.v * 100), true);
      d.setUint16(4, this.m & 65535, true); d.setUint8(6, this.m >> 16); d.setInt16(7, this.inc * 10, true);
      this.onData(d);
      hrNow = Math.round(85 + this.v * 9 + this.inc * 2 + Math.random() * 3); hrAt = Date.now();
    }, 500);
  }
  async write(b) {
    const v = b[1] | b[2] << 8;
    if (b[0] === 7) this.t = 1; if (b[0] === 8) this.t = 0; if (b[0] === 2) this.t = v / 100; if (b[0] === 3) this.inc = v / 10;
    setTimeout(() => this.onReply(new DataView(new Uint8Array([0x80, b[0], 1]).buffer)), 30);
  }
  close() { this.live = false; clearInterval(this.timer); hrNow = 0; }
}

/* ---------- pripojenie ---------- */
let tm = null, hrDev = null, hrNow = 0, hrAt = 0;
let FAST = 1; // iba na testovanie ukážky
const sleep = ms => new Promise(r => setTimeout(r, ms));
function chip(id, title, text, on) { $(id).className = on ? 'on' : ''; $(id).innerHTML = `<b>${esc(title)}</b><span>${esc(text)}</span>`; }
function bleOk() {
  if (navigator.bluetooth) return true;
  msg('Tento prehliadač nevie Bluetooth. Otvorte aplikáciu v Chrome na Androide cez adresu https.', true); return false;
}
async function openTm(dev) {
  chip('cTm', 'Pás', 'Pripájam…');
  const t = new BleTreadmill();
  try {
    await t.connect(dev);
    tm = t; chip('cTm', t.name, 'Pripojený', true); msg(''); draw(); return true;
  } catch (e) {
    t.live = false; log('Pás: ' + e.message); chip('cTm', 'Pás', 'Pripojiť'); return false;
  }
}
$('cTm').onclick = async () => {
  if (tm) { if (run.state !== 'idle') return msg('Najprv ukončite tréning.'); const o = tm; tm = null; o.close(); chip('cTm', 'Pás', 'Pripojiť'); return draw(); }
  if (!bleOk()) return;
  let dev;
  try { dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'FS-' }, { services: [0x1826] }], optionalServices: [0x1826] }); } catch (e) { return log(e.message); }
  if (!dev._l) {
    dev._l = true;
    dev.addEventListener('gattserverdisconnected', async () => {
      if (!tm || tm.dev !== dev) return;
      tm.live = false; tm.waiter?.(-1); tm = null; run.hold = true; run.token++;
      if (run.state === 'running' || run.state === 'waiting') run.state = 'paused';
      chip('cTm', 'Pás', 'Odpojený, skúšam znova…');
      msg('Spojenie s pásom vypadlo. Pás môže ďalej bežať, zastavte ho tlačidlom na páse.', true); say('Spojenie s pásom vypadlo.'); draw();
      for (let i = 0; i < 6 && !tm; i++) { await sleep(2000); if (await openTm(dev)) return; }
    });
  }
  if (!await openTm(dev)) msg('Pás sa nepodarilo pripojiť. Zatvorte FitShow aj nRF Connect a skúste znova.', true);
};
async function openHr(dev) {
  const srv = await dev.gatt.connect(), c = await (await srv.getPrimaryService(0x180d)).getCharacteristic(0x2a37);
  c.oncharacteristicvaluechanged = e => { hrNow = parseHr(e.target.value); hrAt = Date.now(); };
  await c.startNotifications(); hrDev = dev; chip('cHr', 'Hodinky', 'Pripojené', true);
}
$('cHr').onclick = async () => {
  if (hrDev) { const d = hrDev; hrDev = null; d.gatt.disconnect(); hrNow = 0; return chip('cHr', 'Hodinky', 'Pripojiť'); }
  if (!bleOk()) return;
  try {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'Xiaomi Watch' }, { services: [0x180d] }], optionalServices: [0x180d] });
    if (!dev._l) {
      dev._l = true;
      dev.addEventListener('gattserverdisconnected', async () => {
        if (hrDev !== dev) return;
        hrDev = null; hrNow = 0; chip('cHr', 'Hodinky', 'Odpojené, skúšam znova…');
        for (let i = 0; i < 6 && !hrDev; i++) { await sleep(3000); try { await openHr(dev); return; } catch (e) { log('Hodinky: ' + e.message); } }
        if (!hrDev) chip('cHr', 'Hodinky', 'Pripojiť');
      });
    }
    chip('cHr', 'Hodinky', 'Pripájam…'); await openHr(dev);
  } catch (e) { log('Hodinky: ' + e.message); if (!hrDev) chip('cHr', 'Hodinky', 'Pripojiť'); if (e.name !== 'NotFoundError') msg('Hodinky sa nepodarilo pripojiť. Zapnite na nich vysielanie tepu a skúste znova.', true); }
};
$('bDemo').onclick = () => { tm = new DemoTreadmill(); chip('cTm', 'Ukážka', 'Ťuknutím ukončíte', true); msg('Ukážka: hodnoty sú vymyslené, nič sa neposiela do pásu.'); draw(); };

/* ---------- beh ----------
   idle → waiting (čaká na rozbehnutie pásu) → running ⇄ paused → idle
   hold = aplikácia pás neriadi, kým to používateľ znova nepovolí */
let plan = null;
const run = { state: 'idle', hold: false, token: 0, t: 0, dist: 0, step: 0, st: 0, samples: [] };
let last = 0, lock = null, target = null;
const ctl = () => !!tm && tm.canCtl && !run.hold;
async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && run.state !== 'idle') wake(); });

function fitSpeed(v) {
  const r = tm.range, hi = Math.min(r.max, set.limit);
  return Math.floor(clamp(v, Math.min(r.min, hi), hi) / r.inc + 1e-6) * r.inc;
}
async function sendTarget(v, incl) {
  if (!ctl() || run.state !== 'running') return;
  const t = tm, tok = run.token;
  target = fitSpeed(v);
  const r = await t.cmd([2, ...le16(Math.round(target * 100))]);
  if (tok !== run.token || t !== tm) return;
  if (r !== 1 && r !== -1) msg('Pás nepotvrdil zmenu rýchlosti. Nastavte ju tlačidlami na páse.', true);
  if (incl !== undefined && t.iRange && ctl() && run.state === 'running') {
    const q = clamp(Math.round(incl / t.iRange.inc) * t.iRange.inc, t.iRange.min, t.iRange.max);
    await t.cmd([3, ...le16(Math.round(q * 10))]);
  }
}
function countdown() {
  return new Promise(res => {
    let n = 3; const b = $('count'), d = b.firstElementChild;
    const end = ok => { clearInterval(i); b.hidden = true; b.onclick = null; res(ok); };
    b.hidden = false; d.textContent = n; beep();
    const i = setInterval(() => { if (--n === 0) return end(true); d.textContent = n; beep(); }, 1000);
    b.onclick = () => end(false);
  });
}
async function startBelt() {
  const t = tm, tok = ++run.token;
  if (!await countdown()) return false;
  if (t !== tm || tok !== run.token) return false;
  await t.cmd([0]); if (tok !== run.token) return true;
  const r = await t.cmd([7]); if (tok !== run.token) return true;
  if (r !== 1) { run.hold = true; msg('Pás nepotvrdil spustenie. Spustite ho tlačidlom na páse, aplikácia bude dávať pokyny.', true); }
  return true;
}
$('bStart').onclick = async () => {
  if (run.state !== 'idle') return;
  if (!tm) return msg('Najprv pripojte pás, alebo si vyskúšajte ukážku.');
  Object.assign(run, { state: 'waiting', hold: false, t: 0, dist: 0, step: 0, st: 0, samples: [], nextS: 0, hrS: 0, hrN: 0, hrMax: 0, at: Date.now(), demo: !!tm.demo, warn10: false, hrWarn: 0, plan });
  target = null; msg(''); wake(); draw(); beep();
  if (tm.speed > 0) return onSpeed();
  if (ctl()) { if (!await startBelt()) { run.state = 'idle'; draw(); } }
  else msg('Spustite pás tlačidlom na páse. Meranie sa začne samo.');
};
$('bResume').onclick = async () => {
  if (!tm) return msg('Pás nie je pripojený.', true);
  const wasRunning = run.state === 'running';
  run.hold = false; msg('');
  if (wasRunning) { run.token++; await tm.cmd([0]); announce(); return draw(); }
  if (!ctl()) return msg('Spustite pás tlačidlom na páse.');
  run.state = 'waiting'; draw();
  if (tm.speed > 0) { await tm.cmd([0]); return onSpeed(); }
  if (!await startBelt() && run.state === 'waiting') { run.state = 'paused'; draw(); }
};
$('bStop').onclick = () => finish(false);
async function stopBelt(t) {
  let r = await t.cmd([8, 1], true);
  if (r !== 1) { await t.cmd([0], true); r = await t.cmd([8, 1]); }
  if (r !== 1) { msg('Pás nepotvrdil zastavenie. Použite tlačidlo na páse alebo bezpečnostný kľúč.', true); say('Zastavte pás ručne.'); }
}
function finish(done) {
  if (run.state === 'idle') return;
  run.token++;
  const t = tm, stop = t && t.canCtl; // STOP pás zastaví aj vtedy, keď ho aplikácia práve neriadi
  run.state = 'idle'; target = null;
  $('count').click();
  if (stop) stopBelt(t);
  lock?.release?.(); lock = null;
  if (run.t >= 10) {
    hist.unshift(record());
    if (!save('hist', hist)) msg('História sa nedá uložiť, pamäť je plná.', true);
    if (!stop) msg((done ? 'Tréning je hotový.' : 'Tréning je uložený.') + ' Pás zastavte tlačidlom na páse.');
    else msg(done ? 'Tréning je hotový a uložený.' : 'Tréning je uložený.');
  }
  try { localStorage.removeItem('rec'); } catch {}
  if (done) say('Tréning je hotový.');
  draw();
}
const record = () => ({ at: run.at, name: run.plan?.name || 'Voľný beh', demo: run.demo, t: Math.round(run.t), dist: Math.round(run.dist), hr: run.hrN ? Math.round(run.hrS / run.hrN) : 0, hrMax: run.hrMax, s: run.samples });

function beltStopped(why) {
  if (run.state !== 'running') return;
  run.state = 'paused'; run.hold = true; run.token++; target = null; run.slowing = tm.speed > 0;
  msg(why + ' Meranie je pozastavené.'); say('Pauza.'); draw();
}
function onSpeed() {
  if (tm.speed === 0) run.slowing = false; // dobiehajúci pás nesmie tréning znova spustiť
  if (tm.speed > 0 && (run.state === 'waiting' || (run.state === 'paused' && !run.slowing))) {
    if (!$('count').hidden) return;
    run.state = 'running'; last = performance.now(); if (!run.hold) msg('');
    announce(); draw();
  } else if (tm.speed === 0 && run.state === 'running') beltStopped('Pás stojí.');
}
function announce() {
  const s = run.plan?.steps[run.step];
  if (!s) return;
  say(`${s.name}. ${nf(s.speed)} kilometra za hodinu.` + (s.incl ? ` Sklon ${nf(s.incl, 0)} percent.` : ''));
  const inclUsed = run.plan.steps.some(x => x.incl);
  sendTarget(s.speed, inclUsed ? s.incl : undefined);
}
function tick() {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 2) * (run.demo ? FAST : 1); // po uspatí telefónu sa kroky nepreskočia
  last = now;
  if (run.state !== 'running') return;
  run.t += dt;
  if (tm.lastDist === undefined) run.dist += tm.speed / 3.6 * dt;
  const hr = curHr();
  if (hr) { run.hrS += hr * dt; run.hrN += dt; run.hrMax = Math.max(run.hrMax, hr); }
  if (hr && maxHr() && hr >= maxHr() && Date.now() - run.hrWarn > 60000) { run.hrWarn = Date.now(); say('Tep je na maxime, spomaľte.'); msg('Tep je na maxime, spomaľte.', true); }
  if (run.t >= run.nextS) { run.samples.push([Math.round(run.t), +tm.speed.toFixed(1), hr]); run.nextS = run.t + 5; if (run.samples.length % 3 === 0) save('rec', record()); }
  const st = run.plan?.steps;
  if (!st) return;
  run.st += dt;
  const s = st[run.step], n = st[run.step + 1], left = s.dur - run.st;
  if (left <= 10 && left > 0 && s.dur > 20 && !run.warn10) { run.warn10 = true; say(n ? `O desať sekúnd ${nf(n.speed)}.` : 'O desať sekúnd koniec.'); }
  if (left <= 0) {
    run.st = 0; run.warn10 = false;
    if (!n) return finish(true);
    run.step++; announce();
  }
}
function nudge(d) { if (ctl() && run.state === 'running') sendTarget((target ?? tm.speed) + d); }
$('bMinus').onclick = () => nudge(-.5); $('bPlus').onclick = () => nudge(.5);
$('bClear').onclick = () => { plan = null; draw(); };

/* ---------- tep ---------- */
const maxHr = () => set.max || (set.age ? 220 - set.age : 0);
const curHr = () => Date.now() - hrAt < 8000 ? hrNow : 0;
const ZONES = [[0, 'pokoj', '#9dabb8'], [.5, 'zóna 1', '#7cc4ff'], [.6, 'zóna 2', '#5fd38d'], [.7, 'zóna 3', '#f5d547'], [.8, 'zóna 4', '#ff9a3d'], [.9, 'zóna 5', '#ff6b6e']];
const zoneOf = hr => maxHr() && hr ? ZONES.filter(z => hr / maxHr() >= z[0]).pop() : null;

/* ---------- vykreslenie behu ---------- */
function draw() {
  const v = tm?.speed || 0, hr = curHr(), z = zoneOf(hr), st = run.state, act = st !== 'idle', p = act ? run.plan : plan;
  $('vSpeed').textContent = nf(v); $('vIncl').textContent = tm?.incl ? `· sklon ${nf(tm.incl)} %` : '';
  $('vTime').textContent = hms(Math.floor(run.t)); $('vDist').textContent = nf(run.dist / 1000, 2);
  $('vPace').textContent = v >= 1 ? hms(3600 / v) : '–';
  $('vHr').textContent = hr || '–'; $('zone').textContent = z ? z[1] : ''; $('hrBox').style.setProperty('--z', z ? z[2] : 'var(--tx)');
  $('step').hidden = !p;
  if (p) {
    const i = act ? run.step : 0, s = p.steps[i], n = p.steps[i + 1], e = act ? run.st : 0;
    $('sName').textContent = act ? `${s.name} (${i + 1}/${p.steps.length})` : p.name;
    $('sLeft').textContent = hms(Math.ceil(act ? s.dur - e : total(p)));
    $('sTarget').textContent = act ? `Cieľ ${nf(ctl() ? fitSpeed(s.speed) : s.speed)} km/h${ctl() && s.speed > set.limit ? ' (váš limit)' : ''}${s.incl ? `, sklon ${nf(s.incl)} %` : ''}` : `${p.steps.length} krokov, začína sa na ${nf(s.speed)} km/h`;
    $('sBar').style.width = (act ? e / s.dur * 100 : 0) + '%';
    $('sNext').textContent = act ? (n ? `Potom: ${n.name}, ${nf(n.speed)} km/h` : 'Posledný krok') : '';
  }
  $('bStart').hidden = act; $('bStart').textContent = plan ? 'Začať tréning' : 'Začať voľný beh';
  $('bStop').hidden = !act; $('bStop').textContent = tm?.canCtl ? 'STOP' : 'Ukončiť tréning';
  const rs = !!tm && tm.canCtl && (st === 'paused' || (st === 'running' && run.hold));
  $('bResume').hidden = !rs; $('bResume').textContent = st === 'running' ? 'Znova riadiť pás' : 'Pokračovať';
  $('bMinus').hidden = $('bPlus').hidden = !(st === 'running' && ctl());
  $('bPick').hidden = act || !plan; $('demoP').hidden = !!tm || act;
}
setInterval(() => { tick(); if (!$('t-run').hidden) draw(); }, 250);

/* ---------- tréningy ---------- */
function profile(p) {
  const T = total(p), m = Math.max(...p.steps.map(s => s.speed), 1); let x = 0;
  return `<svg class="prof" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">${p.steps.map(s => { const w = s.dur / T * 100, h = s.speed / m * 20, r = `<rect x="${x}" y="${20 - h}" width="${Math.max(w - .4, .2)}" height="${h}" fill="#ffb224"/>`; x += w; return r; }).join('')}</svg>`;
}
function drawPlans() {
  $('editor').hidden = true; $('planList').hidden = false;
  const it = (p, own) => {
    const mx = Math.max(...p.steps.map(s => s.speed));
    return `<div class="item"><h3>${esc(p.name)}</h3><div class="mut">${hms(total(p))}, ${p.steps.length} krokov, najviac ${nf(mx)} km/h${mx > set.limit ? `. Nad váš limit ${nf(set.limit)} km/h` : ''}</div>${profile(p)}
    <div class="row"><button class="pri" data-a="use" data-id="${p.id}">Vybrať</button><button data-a="edit" data-id="${p.id}">${own ? 'Upraviť' : 'Kopírovať a upraviť'}</button>${own ? `<button data-a="del" data-id="${p.id}">Zmazať</button>` : ''}</div></div>`;
  };
  $('planList').innerHTML = `<h1>Tréningy</h1><div class="row"><button class="pri" data-a="new">Nový tréning</button><button data-a="gen">Nové intervaly</button></div>
    <h2>Moje</h2>${mine.map(p => it(p, true)).join('') || '<p class="mut">Zatiaľ nemáte vlastný tréning. Vytvorte nový, alebo si skopírujte hotový.</p>'}<h2>Hotové</h2>${PRESETS.map(p => it(p)).join('')}`;
}
let ed = null;
$('planList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.dataset.id, own = mine.find(p => p.id === id), p = own || PRESETS.find(x => x.id === id);
  if (b.dataset.a === 'use') { if (run.state !== 'idle') { tab('run'); return msg('Najprv ukončite prebiehajúci tréning.'); } plan = p; tab('run'); }
  if (b.dataset.a === 'edit') { ed = structuredClone(p); if (!own) { ed.id = 'm' + Date.now(); ed.name += ' (moje)'; } drawEd(); }
  if (b.dataset.a === 'del' && confirm(`Zmazať tréning „${p.name}“?`)) { mine = mine.filter(x => x !== p); if (plan === p) plan = null; save('plans', mine); drawPlans(); }
  if (b.dataset.a === 'new') { ed = { id: 'm' + Date.now(), name: 'Môj tréning', steps: [S('Rozohriatie', 5, 4.5), S('Beh', 10, 7), S('Vychladnutie', 5, 4)] }; drawEd(); }
  if (b.dataset.a === 'gen') drawGen();
};
function drawGen() {
  const f = (id, l, v) => `<label>${l}<input id="${id}" inputmode="decimal" value="${v}"></label>`;
  $('planList').hidden = true; $('editor').hidden = false;
  $('editor').innerHTML = `<h1>Nové intervaly</h1>
   <div class="row">${f('g1', 'Rozohriatie (min)', 5)}${f('g2', 'km/h', '4,5')}</div>
   <div class="row">${f('g3', 'Rýchlo (s)', 60)}${f('g4', 'km/h', '8')}</div>
   <div class="row">${f('g5', 'Voľne (s)', 90)}${f('g6', 'km/h', '5')}</div>
   ${f('g7', 'Počet opakovaní', 8)}
   <div class="row">${f('g8', 'Vychladnutie (min)', 5)}${f('g9', 'km/h', '4')}</div>
   <p class="row"><button data-a="cancel">Zrušiť</button><button class="pri" data-a="make">Vytvoriť</button></p>`;
}
function drawEd() {
  $('planList').hidden = true; $('editor').hidden = false;
  $('editor').innerHTML = `<h1>Úprava tréningu</h1><label>Názov<input id="eName" maxlength="60" value="${esc(ed.name)}"></label>
  <p class="mut" id="eSum">Spolu ${hms(total(ed))}</p>
  ${ed.steps.map((s, i) => `<div class="st" data-i="${i}"><label>Krok ${i + 1}<input data-k="name" maxlength="40" value="${esc(s.name)}"></label>
   <div class="f"><label>min<input data-k="m" inputmode="numeric" value="${Math.floor(s.dur / 60)}"></label><label>s<input data-k="s" inputmode="numeric" value="${s.dur % 60}"></label><label>km/h<input data-k="speed" inputmode="decimal" value="${nf(s.speed)}"></label><label>sklon %<input data-k="incl" inputmode="decimal" value="${nf(s.incl || 0, s.incl % 1 ? 1 : 0)}"></label></div>
   <div class="row b"><button data-a="up" aria-label="Posunúť vyššie">Vyššie</button><button data-a="down" aria-label="Posunúť nižšie">Nižšie</button><button data-a="dup">Kópia</button><button data-a="rm">Zmazať</button></div></div>`).join('')}
  <button data-a="add">Pridať krok</button><p class="row"><button data-a="cancel">Zrušiť</button><button class="pri" data-a="save">Uložiť</button></p><p id="eErr" class="mut" role="alert"></p>`;
}
function readEd() {
  ed.name = $('eName').value.trim() || 'Môj tréning';
  document.querySelectorAll('.st').forEach(r => {
    const g = k => r.querySelector(`[data-k=${k}]`).value, s = ed.steps[r.dataset.i];
    s.name = g('name').trim() || 'Krok'; s.dur = Math.round((toNum(g('m')) || 0) * 60 + (toNum(g('s')) || 0)); s.speed = toNum(g('speed')) || 0; s.incl = toNum(g('incl')) || 0;
  });
}
const badStep = s => !(s.dur >= 5 && s.dur <= 14400) ? 'čas musí byť aspoň 5 sekúnd' : !(s.speed >= .5 && s.speed <= 25) ? 'rýchlosť musí byť 0,5 až 25 km/h' : !(s.incl >= -10 && s.incl <= 40) ? 'sklon je mimo rozsahu' : '';
$('editor').oninput = () => { if ($('eName')) { readEd(); $('eSum').textContent = 'Spolu ' + hms(total(ed)); } };
$('editor').onclick = e => {
  const a = e.target.closest('button')?.dataset.a; if (!a) return;
  if (a === 'cancel') return drawPlans();
  if (a === 'make') {
    const g = i => toNum($('g' + i).value) || 0;
    ed = { id: 'm' + Date.now(), name: `Intervaly ${g(7)}×${g(3)} s`, steps: [S('Rozohriatie', g(1), g(2)), ...rep(clamp(Math.round(g(7)), 1, 50), S('Rýchlo', g(3) / 60, g(4)), S('Voľne', g(5) / 60, g(6))), S('Vychladnutie', g(8), g(9))].filter(s => s.dur > 0) };
    return drawEd();
  }
  readEd();
  const st = ed.steps, i = +e.target.closest('.st')?.dataset.i;
  if (a === 'save') {
    const k = st.findIndex(badStep);
    if (!st.length || k >= 0) { $('eErr').textContent = st.length ? `Krok ${k + 1}: ${badStep(st[k])}.` : 'Pridajte aspoň jeden krok.'; return; }
    const j = mine.findIndex(p => p.id === ed.id); if (j < 0) mine.unshift(ed); else mine[j] = ed;
    if (plan?.id === ed.id) plan = ed;
    if (!save('plans', mine)) alert('Tréning sa nepodarilo uložiť.');
    return drawPlans();
  }
  if (a === 'add') st.push({ ...(st.at(-1) || S('Krok', 2, 5)) });
  if (a === 'dup') st.splice(i, 0, { ...st[i] });
  if (a === 'rm') st.splice(i, 1);
  if (a === 'up' && i) [st[i - 1], st[i]] = [st[i], st[i - 1]];
  if (a === 'down' && i < st.length - 1) [st[i + 1], st[i]] = [st[i], st[i + 1]];
  const y = scrollY; drawEd(); scrollTo(0, y);
};

/* ---------- história ---------- */
function chart(s, k, color, label) {
  const pts = s.filter(p => p[k] > 0); if (pts.length < 2) return '';
  const T = s.at(-1)[0] || 1, v = pts.map(p => p[k]), hi = Math.max(...v), lo = k === 1 ? 0 : Math.min(...v) - 5;
  return `<div class="mut">${label}, najviac ${nf(hi, k === 1 ? 1 : 0)}</div><svg class="prof" style="height:70px" viewBox="0 0 100 50" preserveAspectRatio="none" role="img" aria-label="${label}"><polyline fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map(p => `${(p[0] / T * 100).toFixed(2)},${(48 - (p[k] - lo) / (hi - lo || 1) * 46).toFixed(2)}`).join(' ')}"/></svg>`;
}
function drawHist() {
  $('hist').innerHTML = hist.map((h, i) => `<div class="item"><h3>${esc(h.name)}${h.demo ? ' (ukážka)' : ''}</h3><div class="mut">${new Date(h.at).toLocaleString('sk', { dateStyle: 'medium', timeStyle: 'short' })}</div>
   <div>${hms(h.t)}, ${nf(h.dist / 1000, 2)} km, priemer ${nf(h.t ? h.dist / h.t * 3.6 : 0)} km/h${h.hr ? `, tep ${h.hr} (max ${h.hrMax})` : ''}</div>
   <details><summary class="mut" style="padding:10px 0">Priebeh</summary>${chart(h.s, 1, '#ffb224', 'Rýchlosť km/h')}${chart(h.s, 2, '#ff6b6e', 'Tep')}<button data-i="${i}">Zmazať záznam</button></details></div>`).join('') || '<p class="mut">Tu sa objavia dokončené tréningy.</p>';
}
$('hist').onclick = e => { const i = e.target.dataset.i; if (i !== undefined && confirm('Zmazať tento záznam?')) { hist.splice(i, 1); save('hist', hist); drawHist(); } };

/* ---------- nastavenia ---------- */
function drawSet() {
  $('iAge').value = set.age ?? ''; $('iMax').value = set.max ?? ''; $('iLim').value = set.limit; $('iVoice').checked = set.voice;
  $('ctlState').textContent = set.control ? 'Zapnuté. Aplikácia môže pás spustiť, zastaviť a meniť rýchlosť.' : 'Vypnuté. Aplikácia iba číta údaje a hovorí, akú rýchlosť si máte nastaviť.';
  $('bCtl').textContent = set.control ? 'Vypnúť ovládanie' : 'Zapnúť ovládanie';
  $('log').textContent = logs.slice().reverse().join('\n');
}
const num = (el, a, b) => { const v = toNum(el.value); return v >= a && v <= b ? v : null; };
$('iAge').onchange = e => { set.age = num(e.target, 10, 99); save('set', set); drawSet(); };
$('iMax').onchange = e => { set.max = num(e.target, 100, 230); save('set', set); drawSet(); };
$('iLim').onchange = e => { set.limit = num(e.target, 1, 20) ?? set.limit; save('set', set); drawSet(); };
$('iVoice').onchange = e => { set.voice = e.target.checked; save('set', set); };
const dlg = $('dCtl'), boxes = [...dlg.querySelectorAll('input')], yes = dlg.querySelector('[value=yes]');
dlg.oninput = () => { yes.disabled = !boxes.every(b => b.checked); };
dlg.onclose = () => { if (dlg.returnValue === 'yes') { set.control = true; save('set', set); drawSet(); } };
$('bCtl').onclick = () => {
  if (run.state !== 'idle') return alert('Najprv ukončite tréning.');
  if (set.control) { set.control = false; save('set', set); return drawSet(); }
  boxes.forEach(b => { b.checked = false; }); yes.disabled = true; dlg.returnValue = ''; dlg.showModal();
};
$('bExp').onclick = () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ plans: mine, hist })], { type: 'application/json' }));
  a.download = 'moj-pas-zaloha.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('bImp').onclick = () => $('fImp').click();
$('fImp').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    const ps = (d.plans || []).map((p, i) => ({ id: /^m\w+$/.test(p.id) ? p.id : 'm' + Date.now() + i, name: String(p.name).slice(0, 60), steps: p.steps.map(s => ({ name: String(s.name).slice(0, 40), dur: +s.dur, speed: +s.speed, incl: +s.incl || 0 })) }));
    if (ps.some(p => !p.steps.length || p.steps.some(badStep))) throw Error('neplatný tréning');
    const hs = (d.hist || []).map(h => ({ at: +h.at, name: String(h.name), demo: !!h.demo, t: +h.t, dist: +h.dist, hr: +h.hr || 0, hrMax: +h.hrMax || 0, s: h.s.map(x => x.map(Number)) }));
    mine = [...ps, ...mine.filter(m => !ps.some(p => p.id === m.id))];
    hist = [...hs, ...hist.filter(h => !hs.some(x => x.at === h.at))].sort((a, b) => b.at - a.at);
    alert(save('plans', mine) && save('hist', hist) ? 'Záloha je načítaná.' : 'Zálohu sa nepodarilo uložiť.');
  } catch (err) { alert('Súbor sa nedá načítať: ' + err.message); }
  e.target.value = '';
};
$('bCopy').onclick = async () => { try { await navigator.clipboard.writeText(logs.join('\n')); $('bCopy').textContent = 'Skopírované'; setTimeout(() => { $('bCopy').textContent = 'Kopírovať záznam'; }, 2000); } catch { alert('Kopírovanie zlyhalo, spravte snímku obrazovky.'); } };

function tab(t) {
  for (const n of ['run', 'plan', 'hist', 'set']) $('t-' + n).hidden = n !== t;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  ({ run: draw, plan: drawPlans, hist: drawHist, set: drawSet })[t](); scrollTo(0, 0);
}
document.querySelector('nav').onclick = e => { const t = e.target.dataset.t; if (t) tab(t); };

const rec = load('rec', null); // tréning, ktorý prerušilo zatvorenie aplikácie
if (rec) { hist.unshift(rec); if (save('hist', hist)) localStorage.removeItem('rec'); msg('Prerušený tréning som uložil do histórie.'); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
draw();
