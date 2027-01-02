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
const logs = load('log', []);
function log(t) {
  logs.push(new Date().toLocaleTimeString('sk') + ' ' + t);
  if (logs.length > 300) logs.shift();
  save('log', logs);
  if (!$('t-set').hidden) $('log').textContent = logs.slice().reverse().join('\n');
}
const hex = dv => [...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)].map(b => b.toString(16).padStart(2, '0')).join(' ');
let msgT = 0;
function msg(t, bad) { for (const i of ['msg', 'pMsg']) { $(i).hidden = !t; $(i).textContent = t || ''; $(i).className = bad ? 'bad' : ''; } clearTimeout(msgT); if (t && !bad) msgT = setTimeout(() => { if (run.state === 'running') $('pMsg').hidden = true; }, 5000); if (t) log(t); }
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
const set = Object.assign({ age: null, max: null, limit: 10, voice: true, control: false, kg: null, alert: null, ramp: 'mid', count: false, mic: 'off', words: {}, wide: true, tint: false, look: 'dark' }, load('set', {}));
if (set.v !== 2) { set.v = 2; if (set.age) set.max = set.alert = 220 - set.age; save('set', set); }
const S = (name, min, speed, incl = 0) => ({ name, dur: Math.round(min * 60), speed, incl });
const rep = (n, ...a) => Array.from({ length: n }, () => a.map(x => ({ ...x }))).flat();
const PRESETS = [
  { id: 'w1', kind: 'walk', name: 'Ľahká chôdza', steps: [S('Rozohriatie', 3, 3), S('Chôdza', 14, 4.5), S('Vychladnutie', 3, 3)] },
  { id: 'w2', kind: 'walk', name: 'Chôdzové intervaly', steps: [S('Rozohriatie', 4, 3.5), ...rep(6, S('Svižne', 2, 5.5), S('Voľne', 1.5, 4)), S('Vychladnutie', 4, 3)] },
  { id: 'w3', kind: 'walk', name: 'Chôdzová pyramída', steps: [S('Rozohriatie', 4, 3), S('Stupeň 1', 3, 4), S('Stupeň 2', 3, 4.5), S('Stupeň 3', 3, 5), S('Vrchol', 3, 5.6), S('Stupeň 3', 3, 5), S('Stupeň 2', 3, 4.5), S('Stupeň 1', 3, 4), S('Vychladnutie', 4, 3)] },
  { id: 'w4', kind: 'walk', name: 'Chôdza do kopca', steps: [S('Rozohriatie', 5, 3.5), ...rep(5, S('Do kopca', 2, 4.5, 5), S('Rovina', 2, 4.5, 0)), S('Vychladnutie', 4, 3)] },
  { id: 'p2', kind: 'run', name: 'Chôdza a beh', steps: [S('Rozohriatie', 5, 4.5), ...rep(6, S('Beh', 1, 7), S('Chôdza', 2, 4.5)), S('Vychladnutie', 4, 3.5)] },
  { id: 'p3', kind: 'run', name: 'Rovnomerný beh', steps: [S('Rozohriatie', 5, 5), S('Beh', 20, 7.5), S('Vychladnutie', 5, 4)] },
  { id: 'p4', kind: 'run', name: 'Intervaly 1 : 1', steps: [S('Rozohriatie', 5, 5), ...rep(8, S('Rýchlo', 1, 9.5), S('Voľne', 1, 5.5)), S('Vychladnutie', 4, 4)] },
  { id: 'p5', kind: 'run', name: 'Pyramída', steps: [S('Rozohriatie', 4, 5), S('Stupeň 1', 2, 6.5), S('Stupeň 2', 2, 7.5), S('Stupeň 3', 2, 8.5), S('Vrchol', 2, 9.5), S('Stupeň 3', 2, 8.5), S('Stupeň 2', 2, 7.5), S('Stupeň 1', 2, 6.5), S('Vychladnutie', 4, 4)] },
];
const kindOf = p => p.kind || (Math.max(...p.steps.map(s => s.speed)) <= 6 ? 'walk' : 'run');
let planKind = 'walk';
let mine = load('plans', []), hist = load('hist', []);
const total = p => p.steps.reduce((a, s) => a + s.dur, 0);

/* ---------- vzhľad: tmavý, svetlý alebo podľa telefónu ---------- */
const sysLight = matchMedia('(prefers-color-scheme:light)');
function applyLook() {
  const l = set.look === 'light' || (set.look === 'auto' && sysLight.matches);
  document.documentElement.dataset.look = l ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]').content = l ? '#ffffff' : '#10151a';
}
sysLight.addEventListener('change', applyLook); applyLook();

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
    if (d.kcal !== undefined) {
      if (this.lastKcal !== undefined && d.kcal > this.lastKcal && run.state === 'running') run.tkcal += d.kcal - this.lastKcal;
      this.lastKcal = d.kcal;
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
/* Virtuálny pás: hovorí rovnakými bajtmi a má rovnaké rozsahy a oneskorenia ako skutočný FS-BCCF3D. */
class DemoTreadmill extends Treadmill {
  constructor() {
    super(); this.name = 'Virtuálny pás'; this.demo = true; this.canCtl = true; this.t = 0; this.v = 0; this.m = 0; this.inc = 0; this.kc = 0;
    this.range = { min: 1, max: 14, inc: 0.1 }; this.iRange = { min: 0, max: 15, inc: 1 };
    this.timer = setInterval(() => {
      const was = this.v, s = this.t ? .4 : .25; // zastavenie zo 4 km/h trvá asi 8 sekúnd
      this.v = Math.abs(this.t - this.v) < s ? this.t : this.v + Math.sign(this.t - this.v) * s;
      this.m += this.v / 3.6 * .5 * FAST; this.kc += this.v * .5 / 60 * FAST;
      const d = new DataView(new ArrayBuffer(19));
      d.setUint16(0, 0x058c, true); d.setUint16(2, Math.round(this.v * 100), true);
      d.setUint16(4, this.m & 65535, true); d.setUint8(6, this.m >> 16); d.setInt16(7, this.inc * 10, true);
      d.setUint16(11, this.kc, true); d.setUint16(13, 65535, true); d.setUint8(15, 255);
      this.onData(d);
      if (was > 0 && this.v === 0) { this.inc = 0; this.status(2, 1); }
      if (!hrDev) { hrNow = Math.round(85 + this.v * 9 + this.inc * 2 + Math.random() * 3); hrAt = Date.now(); }
    }, 500);
  }
  status(...b) { this.onStatus(new DataView(new Uint8Array(b).buffer)); }
  async write(b) {
    const v = b[1] | b[2] << 8;
    if (b[0] === 7) { this.status(4); clearTimeout(this.go); this.go = setTimeout(() => { this.t = 1; }, 3000); }
    if (b[0] === 8) { clearTimeout(this.go); this.t = 0; }
    if (b[0] === 2) this.t = v / 100;
    if (b[0] === 3) this.inc = v / 10;
    setTimeout(() => this.onReply(new DataView(new Uint8Array([0x80, b[0], 1]).buffer)), 30);
  }
  close() { this.live = false; clearInterval(this.timer); clearTimeout(this.go); if (!hrDev) hrNow = 0; }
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
  if (!tm) chip('cTm', 'Pás', 'Pripájam…');
  const t = new BleTreadmill();
  try {
    await t.connect(dev);
    if (tm) { // medzitým sa zapol virtuálny pás alebo sa pripojil ten istý
      t.live = false; if (tm.dev !== dev) dev.gatt.disconnect();
      return tm.dev === dev;
    }
    tm = t; chip('cTm', t.name, 'Pripojený', true); msg(''); draw(); return true;
  } catch (e) {
    t.live = false; log('Pás: ' + e.message); if (!tm) chip('cTm', 'Pás', 'Pripojiť'); return false;
  }
}
function bindTm(dev) {
  if (dev._l) return;
  dev._l = true;
  dev.addEventListener('gattserverdisconnected', async () => {
    if (!tm || tm.dev !== dev) return;
    tm.live = false; tm.waiter?.(-1); tm = null; run.hold = true; run.token++; run.cmdAt = 0; run.goal = run.inclGoal = null;
    if (run.state === 'running' || run.state === 'waiting') run.state = 'paused';
    chip('cTm', 'Pás', 'Odpojený, skúšam znova…');
    msg('Spojenie s pásom vypadlo. Pás môže ďalej bežať, zastavte ho tlačidlom na páse.', true); say('Spojenie s pásom vypadlo.'); draw();
    for (let i = 0; i < 6 && !tm; i++) { await sleep(2000); if (!tm && await openTm(dev)) return; }
  });
}
async function pickTm() {
  if (!bleOk()) return;
  let dev;
  try { dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'FS-' }, { services: [0x1826] }], optionalServices: [0x1826] }); } catch (e) { return log(e.message); }
  bindTm(dev);
  if (await openTm(dev)) { set.tmId = dev.id; save('set', set); }
  else msg('Pás sa nepodarilo pripojiť. Zatvorte FitShow aj nRF Connect a skúste znova.', true);
}
$('cTm').onclick = () => {
  if (!tm) return pickTm();
  const o = tm; tm = null; o.close(); chip('cTm', 'Pás', 'Pripojiť'); msg(''); draw();
};
async function openHr(dev) {
  const srv = await dev.gatt.connect(), c = await (await srv.getPrimaryService(0x180d)).getCharacteristic(0x2a37);
  c.oncharacteristicvaluechanged = e => { hrNow = parseHr(e.target.value); hrAt = Date.now(); };
  await c.startNotifications(); hrDev = dev; chip('cHr', 'Hodinky', 'Pripojené', true);
}
function bindHr(dev) {
  if (dev._l) return;
  dev._l = true;
  dev.addEventListener('gattserverdisconnected', async () => {
    if (hrDev !== dev) return;
    hrDev = null; hrNow = 0; chip('cHr', 'Hodinky', 'Odpojené, skúšam znova…');
    for (let i = 0; i < 6 && !hrDev; i++) { await sleep(3000); try { if (!hrDev) await openHr(dev); return; } catch (e) { log('Hodinky: ' + e.message); } }
    if (!hrDev) chip('cHr', 'Hodinky', 'Pripojiť');
  });
}
async function pickHr() {
  if (!bleOk()) return;
  try {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'Xiaomi Watch' }, { services: [0x180d] }], optionalServices: [0x180d] });
    bindHr(dev); chip('cHr', 'Hodinky', 'Pripájam…'); await openHr(dev);
    set.hrId = dev.id; save('set', set); msg('');
  } catch (e) { log('Hodinky: ' + e.message); if (!hrDev) chip('cHr', 'Hodinky', 'Pripojiť'); if (e.name !== 'NotFoundError') msg('Hodinky sa nepodarilo pripojiť. Zapnite na nich vysielanie tepu a skúste znova.', true); }
}
$('cHr').onclick = () => {
  if (!hrDev) return pickHr();
  const d = hrDev; hrDev = null; d.gatt.disconnect(); hrNow = 0; chip('cHr', 'Hodinky', 'Pripojiť');
};
$('bDemo').onclick = async () => {
  const a = await ask('Virtuálny pás', 'Správa sa ako váš pás, ale nič sa nehýbe. Ak pripojíte hodinky, tep bude skutočný, inak je vymyslený.', [['1', 'Bežná rýchlosť'], ['10', 'Tréning beží 10× rýchlejšie'], ['x', 'Zrušiť']]);
  if (a === 'x' || tm) return;
  FAST = +a; tm = new DemoTreadmill(); chip('cTm', 'Virtuálny pás', 'Ťuknutím ukončíte', true); msg('Virtuálny pás je pripravený. Do skutočného pásu sa nič neposiela.'); draw();
};
/* Pripojenie bez výberu zariadenia. Chrome to dovolí, len ak si pamätá povolenia (getDevices). */
let autoInfo = 'Najprv raz pripojte pás a hodinky ručne.';
async function waitNear(dev) {
  if (!dev.watchAdvertisements) return;
  const ac = new AbortController();
  const seen = new Promise((res, rej) => { dev.addEventListener('advertisementreceived', res, { once: true }); setTimeout(rej, 20000, Error('nie je v dosahu')); });
  seen.catch(() => {});
  try { await dev.watchAdvertisements({ signal: ac.signal }); await seen; } finally { ac.abort(); }
}
async function autoConnect() {
  if (!navigator.bluetooth) return;
  const flag = 'Chrome si povolenie zatiaľ nepamätá, preto treba pás a hodinky po otvorení vybrať ručne. Môžete skúsiť do adresného riadka Chrome napísať chrome://flags, vyhľadať „new permissions backend for Web Bluetooth“, nastaviť Enabled a Chrome reštartovať. Je to experimentálne nastavenie Chrome.';
  if (!navigator.bluetooth.getDevices) { autoInfo = flag; return; }
  let ds = [];
  try { ds = await navigator.bluetooth.getDevices(); } catch (e) { log('getDevices: ' + e.message); }
  log('Zapamätané zariadenia: ' + ds.length);
  const find = (id, re) => ds.find(d => d.id === id) || ds.find(d => re.test(d.name || ''));
  const t = find(set.tmId, /^FS-/), h = find(set.hrId, /^Xiaomi Watch/);
  autoInfo = t || h ? 'Zapnuté. Aplikácia po otvorení hľadá pás a hodinky sama.' : set.tmId ? flag : autoInfo;
  const loop = async (dev, id, title, has, open, bind) => {
    bind(dev);
    for (let i = 0; i < 15 && !has(); i++) {
      chip(id, title, 'Hľadám… (ťuknutím vyberiete)');
      try { await waitNear(dev); if (!has()) await open(dev); } catch (e) { log(`${title}: ${e?.message || e}`); await sleep(2000); }
    }
    if (!has()) chip(id, title, 'Pripojiť');
  };
  if (t) loop(t, 'cTm', 'Pás', () => tm, openTm, bindTm);
  if (h) loop(h, 'cHr', 'Hodinky', () => hrDev, openHr, bindHr);
}

/* ---------- tréning ----------
   idle → waiting (čaká na rozbehnutie pásu) → running ⇄ paused → idle
   hold = aplikácia pás neriadi, kým to používateľ znova nepovolí
   goal = cieľová rýchlosť, cmd = naposledy poslaná; drive() sa k cieľu približuje po malých krokoch */
let plan = null;
const run = { state: 'idle', hold: false, token: 0, t: 0, dist: 0, step: 0, st: 0, samples: [], goal: null, inclGoal: null, cmd: 0, incl: null, limit: 0, kcal: 0, tkcal: 0 };
const RAMP = { slow: .2, mid: .3, fast: .5 }; // km/h za sekundu
let last = 0, lock = null;
const ctl = () => !!tm && tm.canCtl && !run.hold;
async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && run.state !== 'idle') wake(); });
const limit = () => run.limit || set.limit;
const topSpeed = p => Math.max(...p.steps.map(s => s.speed));
const inclText = p => { const m = Math.max(0, ...p.steps.map(s => s.incl || 0)); return m ? `max. sklon ${nf(m, m % 1 ? 1 : 0)} %` : 'bez sklonu'; };

function fitSpeed(v) {
  const r = tm.range, hi = Math.min(r.max, limit());
  return Math.floor(clamp(v, Math.min(r.min, hi), hi) / r.inc + 1e-6) * r.inc;
}
/* now = spomalenie na žiadosť človeka sa pošle hneď celé */
function setGoal(v, now) {
  if (!ctl() || run.state !== 'running') return;
  if (run.goal === null) run.cmd = lagging() ? Math.min(run.cmd, tm.speed) : tm.speed;
  run.goal = fitSpeed(v); run.jump = !!now && run.goal < run.cmd; run.nextAt = 0;
  drive();
}
function setIncl(v) {
  const q = tm?.iRange; if (!q || !ctl() || run.state !== 'running') return;
  run.inclGoal = clamp(Math.round(v / q.inc) * q.inc, q.min, q.max); drive();
}
async function drive() {
  if (run.busy || !ctl() || run.state !== 'running') return;
  const t = tm, tok = run.token, ok = () => tok === run.token && t === tm;
  run.busy = true;
  try {
    if (run.goal !== null && performance.now() >= run.nextAt) {
      const s = Math.max(RAMP[set.ramp], t.range.inc), d = run.goal - run.cmd;
      const v = fitSpeed(run.jump ? run.goal : d > 0 ? Math.min(run.goal, run.cmd + s) : Math.max(run.goal, run.cmd - 2 * s));
      run.nextAt = performance.now() + 1000;
      const r = await t.cmd([2, ...le16(Math.round(v * 100))]);
      if (!ok()) return;
      if (r === 1) { run.cmd = v; run.cmdAt = performance.now(); if (run.goal !== null && Math.abs(v - run.goal) < .01) { run.goal = null; run.jump = false; } }
      else if (r !== -1) { run.goal = null; msg('Pás nepotvrdil zmenu rýchlosti. Nastavte ju tlačidlami na páse.', true); }
    }
    if (run.inclGoal !== null && ctl() && run.state === 'running') {
      const q = run.inclGoal, r = await t.cmd([3, ...le16(Math.round(q * 10))]);
      if (!ok()) return;
      if (r === 1) run.incl = q; else if (r !== -1) msg('Pás nepotvrdil zmenu sklonu.', true);
      if (run.inclGoal === q) run.inclGoal = null;
    }
  } finally { run.busy = false; }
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
/* Otázka s tlačidlami; zatvorenie bez výberu = zrušiť */
function ask(title, text, opts) {
  const d = $('dAsk');
  d.innerHTML = `<h2 style="margin-top:0">${esc(title)}</h2><p>${esc(text)}</p>${opts.map(([v, l], i) => `<button data-v="${v}" class="${i ? '' : 'pri'}">${esc(l)}</button>`).join('')}`;
  return new Promise(res => {
    let v = 'x';
    d.onclick = e => { if (e.target.dataset.v) { v = e.target.dataset.v; d.close(); res(v); } };
    d.onclose = () => { if (!d.open) res(v); }; // udalosť príde neskôr, vtedy už môže byť otvorená ďalšia otázka
    d.showModal();
  });
}
async function fullPanel(on) {
  try { if (on) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); else if (document.fullscreenElement) await document.exitFullscreen(); } catch (e) { log('Celá obrazovka: ' + e.message); }
  try { if (on) { if (set.wide) { await screen.orientation.lock('landscape'); log('Otočenie: telefón sa otočil'); } } else screen.orientation.unlock(); } catch (e) { log('Otočenie: ' + e.message); }
}
$('bStart').onclick = async () => {
  if (run.state !== 'idle') return;
  if (!tm) {
    const a = await ask('Pás nie je pripojený', 'Zapnite pás a zatvorte FitShow. Potom v zozname vyberte zariadenie, ktorého názov sa začína na FS-.', [['tm', 'Pripojiť pás'], ['demo', 'Vyskúšať na virtuálnom páse'], ['x', 'Zrušiť']]);
    if (a === 'demo' && !tm) return $('bDemo').onclick();
    if (a === 'tm' && !tm) await pickTm();
    if (a !== 'x' && tm) msg('Pás je pripojený. Ťuknite znova na Začať.');
    return;
  }
  if (!curHr()) {
    const a = await ask('Pripojte hodinky', hrDev ? 'Hodinky sú pripojené, ale neposielajú tep. Skontrolujte, či je na nich zapnuté vysielanie tepu.' : 'Na hodinkách zapnite vysielanie tepu a pripojte ich.', [['hr', 'Pripojiť hodinky'], ['no', 'Pokračovať bez hodiniek'], ['x', 'Zrušiť']]);
    if (a === 'x') return;
    if (a === 'hr') { await pickHr(); if (hrDev) msg('Hodinky sú pripojené. Ťuknite na Začať.'); return; }
  }
  let p = plan, lim = set.limit;
  if (p && topSpeed(p) > lim) {
    const m = topSpeed(p);
    const a = await ask('Tréning je rýchlejší ako váš limit', `Ide až na ${nf(m)} km/h, váš limit je ${nf(lim)} km/h.`, [['fit', `Prispôsobiť limitu ${nf(lim)} km/h`], ['up', `Zvýšiť limit na ${nf(m)} km/h len pre tento tréning`], ['x', 'Zrušiť']]);
    if (a === 'x') return;
    if (a === 'up') lim = m;
    else p = { ...p, steps: p.steps.map(s => ({ ...s, speed: Math.max(.5, Math.round(s.speed * lim / m * 10) / 10) })) };
  }
  if (!tm || run.state !== 'idle') return;
  Object.assign(run, { state: 'waiting', hold: false, t: 0, dist: 0, step: 0, st: 0, samples: [], nextS: 0, hrS: 0, hrN: 0, hrMax: 0, at: Date.now(), demo: !!tm.demo, warn10: false, beeped: 9, hrWarn: 0, plan: p, limit: lim, goal: null, inclGoal: null, incl: null, kcal: 0, tkcal: 0, slowing: false });
  run.out = []; run.changed = false; run.cmdAt = 0; run.seg = null; run.base = p; beginStep(); drawProf();
  msg(''); wake(); draw(); beep(); fullPanel(true); micSync();
  if (tm.speed > 0) return onSpeed();
  if (ctl()) { if (!await startBelt() && run.state === 'waiting') endRun(); }
  else msg('Spustite pás tlačidlom na páse. Meranie sa začne samo.');
};
$('bResume').onclick = async () => {
  if (!tm) return msg('Pás nie je pripojený.', true);
  if (run.state === 'paused' && run.slowing) return msg('Počkajte, kým pás úplne zastane.');
  const wasRunning = run.state === 'running';
  run.hold = false; msg('');
  if (wasRunning) { run.token++; await tm.cmd([0]); announce(); return draw(); }
  run.state = 'waiting'; draw();
  if (tm.speed > 0) { await tm.cmd([0]); return onSpeed(); }
  if (!await startBelt() && run.state === 'waiting') { run.state = 'paused'; draw(); }
};
async function stopBelt(t) {
  let r = await t.cmd([8, 1], true);
  if (r !== 1) { await t.cmd([0], true); r = await t.cmd([8, 1]); }
  if (r !== 1) { msg('Pás nepotvrdil zastavenie. Použite tlačidlo na páse alebo bezpečnostný kľúč.', true); say('Zastavte pás ručne.'); }
}
function pause() {
  if (run.state !== 'running' || !tm?.canCtl) return;
  const t = tm; beltStopped('Pauza.'); stopBelt(t);
}
function endRun() {
  run.state = 'idle'; run.limit = 0; run.goal = run.inclGoal = null;
  lock?.release?.(); lock = null; fullPanel(false); micSync(); drawOffer(); draw();
}
function finish(done) {
  if (run.state === 'idle') return;
  run.token++;
  if (run.t >= 10) makeDraft(done);
  const t = tm, stop = t && t.canCtl; // STOP pás zastaví aj vtedy, keď ho aplikácia práve neriadi
  $('count').click();
  endRun();
  if (stop) stopBelt(t);
  if (run.t >= 10) {
    const r = record(); hist.unshift(r);
    if (!save('hist', hist)) msg('História sa nedá uložiť, pamäť je plná.', true);
    else msg(`${done ? 'Tréning je hotový' : 'Tréning je uložený'}: ${hms(r.t)}, ${nf(r.dist / 1000, 2)} km${r.kcal ? `, ${r.kcal} kcal` : ''}.${stop ? '' : ' Pás zastavte tlačidlom na páse.'}`);
  } else msg('');
  try { localStorage.removeItem('rec'); } catch {}
  if (done) say('Tréning je hotový.');
}
$('bStop').onclick = () => finish(false);
$('bPause').onclick = pause;
const kcal = () => Math.round(set.kg ? run.kcal : run.tkcal);
const record = () => ({ at: run.at, name: run.plan?.name || 'Voľný tréning', pid: run.plan?.id, demo: run.demo, t: Math.round(run.t), dist: Math.round(run.dist), kcal: kcal(), hr: run.hrN ? Math.round(run.hrS / run.hrN) : 0, hrMax: run.hrMax, s: run.samples });

function beltStopped(why) {
  if (run.state !== 'running') return;
  run.state = 'paused'; run.hold = true; run.token++; run.cmdAt = 0; run.goal = run.inclGoal = null; run.slowing = tm.speed > 0;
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
/* ---------- skutočný priebeh tréningu ----------
   seg = práve bežiaci úsek, segs = predošlé úseky toho istého kroku, out = hotové kroky.
   Zmena počas kroku ho rozdelí; do 15 sekúnd od začiatku úseku sa iba prepíše jeho hodnota. */
const r1 = v => Math.round(v * 10) / 10;
function beginStep() {
  const s = run.plan?.steps[run.step]; if (!s) return;
  run.segs = []; run.offT = 0; run.v0 = r1(tm.speed);
  run.seg = { name: s.name, dur: 0, speed: r1(ctl() ? fitSpeed(s.speed) : s.speed), incl: s.incl || 0 };
}
function userChange(c) {
  const g = run.seg; if (!g || Object.keys(c).every(k => c[k] === g[k])) return;
  run.changed = true;
  if (g.dur >= 15) { run.segs.push(g); run.seg = { ...g, dur: 0, ...c }; } else Object.assign(g, c);
}
/* Úseky kroku na uloženie. Preskočený krok má skutočnú dĺžku, inak sa zachová plánovaná. */
function stepParts(skipped) {
  const a = [...run.segs, run.seg].map(g => ({ ...g, dur: Math.round(g.dur) })), res = [];
  if (!skipped) a.at(-1).dur = Math.max(0, run.plan.steps[run.step].dur - a.slice(0, -1).reduce((n, g) => n + g.dur, 0));
  for (const g of a) {
    const b = res.at(-1);
    if (b && (g.dur < 5 || (b.speed === g.speed && b.incl === g.incl))) b.dur += g.dur;
    else if (g.dur >= 5) res.push(g);
  }
  return res;
}
/* Rýchlosť zmenená tlačidlami na samotnom páse: ustálená aspoň 6 sekúnd mimo cieľa */
function watchBelt(dt) {
  const v = r1(tm.speed);
  // bez riadenia aplikáciou nie je zmenou rozbeh pásu ani rýchlosť, ktorá ostala z predošlého kroku
  if (!ctl() && (v === run.v0 || v <= tm.range.min)) { run.offT = 0; return; }
  if (run.goal !== null || run.busy || v !== run.offV || Math.abs(v - run.seg.speed) < .15) { run.offV = v; run.offT = 0; return; }
  run.offT += dt;
  if (run.offT >= 6) { run.offT = 0; userChange({ speed: v }); }
}
let draft = load('draft', null);
function makeDraft(closed) {
  if (!run.plan || !run.changed) return;
  const steps = closed ? run.out : [...run.out, ...stepParts(false), ...run.plan.steps.slice(run.step + 1).map(s => ({ ...s }))];
  const key = a => JSON.stringify(a.map(s => [s.dur, s.speed, s.incl || 0]));
  if (!steps.length || key(steps) === key(run.base.steps)) return; // zmena sa vrátila späť
  const n = run.plan.name;
  draft = { from: run.plan.id, was: total(run.base), kind: kindOf(run.plan), name: / – upravený$/.test(n) ? n : n.slice(0, 48) + ' – upravený', steps };
  save('draft', draft);
}
function drawOffer() {
  $('offer').hidden = !draft; if (!draft) return;
  const own = mine.some(p => p.id === draft.from);
  $('offer').innerHTML = `<h2 style="margin-top:0">Uložiť upravený tréning?</h2><p class="mut">Počas tréningu ste ho zmenili. Nová verzia trvá ${hms(total(draft))} (predtým ${hms(draft.was)}), najviac ${nf(topSpeed(draft))} km/h.</p>${profile(draft)}
   <label style="margin-top:12px">Názov<input id="oName" maxlength="60" value="${esc(draft.name)}"></label>
   <button class="pri" data-o="new">Uložiť ako nový</button>${own ? '<button data-o="over">Prepísať pôvodný</button>' : ''}<button data-o="edit">Upraviť pred uložením</button><button data-o="no">Neukladať</button>`;
}
function endDraft() { draft = null; try { localStorage.removeItem('draft'); } catch {} drawOffer(); }
$('offer').onclick = e => {
  const o = e.target.dataset.o; if (!o) return;
  const p = { id: 'm' + Date.now(), kind: draft.kind, name: $('oName').value.trim() || draft.name, steps: draft.steps };
  if (o === 'no') return endDraft();
  if (o === 'edit') { tab('plan'); ed = structuredClone(p); ed.draft = true; return drawEd(); } // ponuka zostane, kým sa tréning neuloží
  const i = o === 'over' ? mine.findIndex(x => x.id === draft.from) : -1;
  if (i >= 0) { p.id = draft.from; if (p.name === draft.name) p.name = mine[i].name; mine[i] = p; } else mine.unshift(p);
  if (!save('plans', mine)) { alert('Tréning sa nepodarilo uložiť.'); return; }
  plan = p; planKind = p.kind; endDraft(); msg(`Tréning „${p.name}“ je uložený medzi vašimi.`); draw();
};
const inclSay = v => v ? `sklon ${nf(v, v % 1 ? 1 : 0)} percent` : 'bez sklonu';
/* Upozornenie 10 sekúnd vopred: povie iba to, čo sa zmení */
function warnText(n) {
  if (!n) return 'O desať sekúnd koniec.';
  const g = run.seg, a = [], i = n.incl || 0;
  if (n.speed !== g.speed || i === g.incl) a.push(`rýchlosť ${nf(n.speed)}`);
  if (i !== g.incl) a.push(inclSay(i));
  return `O desať sekúnd ${a.join(', ')}.`;
}
function announce(was = 0) {
  const s = run.seg; // po pauze platí naposledy zvolená rýchlosť a sklon
  if (!run.plan || !s) return;
  say(`${s.name}. ${nf(s.speed)} kilometra za hodinu.` + (s.incl ? ` Sklon ${nf(s.incl, s.incl % 1 ? 1 : 0)} percent.` : was ? ' Bez sklonu.' : ''));
  setGoal(s.speed);
  if (s.incl || run.changed || run.plan.steps.some(x => x.incl)) setIncl(s.incl);
}
function nextStep(skipped) {
  run.out.push(...stepParts(skipped)); if (skipped) run.changed = true;
  run.st = 0; run.warn10 = false; run.beeped = 9;
  if (run.step + 1 >= run.plan.steps.length) return finish(true);
  const was = run.seg.incl; run.step++; beginStep(); announce(was);
}
function tick() {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 2) * (run.demo ? FAST : 1); // po uspatí telefónu sa kroky nepreskočia
  last = now;
  if (run.state !== 'running') return;
  run.t += dt;
  if (tm.lastDist === undefined) run.dist += tm.speed / 3.6 * dt;
  if (set.kg) { // odhad výdaja podľa vzorcov ACSM pre chôdzu a beh
    const m = tm.speed * 1000 / 60, g = Math.max(0, tm.incl || run.incl || 0) / 100;
    run.kcal += (3.5 + (tm.speed < 7.5 ? .1 * m + 1.8 * m * g : .2 * m + .9 * m * g)) * set.kg / 200 * dt / 60;
  }
  const hr = curHr(), lim = set.alert || maxHr();
  if (hr) { run.hrS += hr * dt; run.hrN += dt; run.hrMax = Math.max(run.hrMax, hr); }
  if (hr && lim && hr >= lim && Date.now() - run.hrWarn > 60000) { run.hrWarn = Date.now(); say('Vysoký tep, spomaľte.'); msg(`Tep dosiahol ${hr}, spomaľte.`, true); }
  if (run.t >= run.nextS) { run.samples.push([Math.round(run.t), +tm.speed.toFixed(1), hr]); run.nextS = run.t + 5; if (run.samples.length % 3 === 0) save('rec', record()); }
  drive();
  const st = run.plan?.steps;
  if (!st) return;
  run.st += dt; run.seg.dur += dt; watchBelt(dt / (run.demo ? FAST : 1));
  const s = st[run.step], n = st[run.step + 1], left = s.dur - run.st;
  if (left <= 10 && left > 0 && s.dur > 20 && !run.warn10) { run.warn10 = true; say(warnText(n)); }
  if (set.count && s.dur >= 10 && left > 0 && left <= 3 && Math.ceil(left) < run.beeped) { run.beeped = Math.ceil(left); beep(660); }
  if (left <= 0) nextStep();
}

/* ---------- povely: rovnaké pre tlačidlá aj hlas ---------- */
const canNow = () => { if (ctl() && run.state === 'running') return true; msg('Aplikácia teraz pás neriadi.'); return false; };
/* Pás za príkazom chvíľu mešká. Počíta sa od poslednej poslanej rýchlosti, inak by „uber“ počas spomaľovania mohlo pridať. */
const lagging = () => !!run.cmdAt && performance.now() - run.cmdAt < (tm.speed > run.cmd ? 20000 : 6000) && run.cmd - tm.speed < 1;
const baseSpeed = () => run.goal ?? (lagging() ? run.cmd : tm.speed);
function changeSpeed(d) {
  if (!canNow()) return;
  const v = fitSpeed(baseSpeed() + d), hi = fitSpeed(99);
  setGoal(v, d < 0); userChange({ speed: r1(v) }); say(d > 0 && v >= hi - .001 ? `Limit ${nf(v)}` : `Rýchlosť ${nf(v)}`);
}
function changeIncl(d) {
  if (!canNow()) return;
  if (!tm.iRange) return msg('Pás neoznámil, že má nastaviteľný sklon.');
  const q = tm.iRange, v = clamp(Math.round(((run.inclGoal ?? run.incl ?? tm.incl) + d) / q.inc) * q.inc, q.min, q.max);
  setIncl(v); userChange({ incl: v }); say(`Sklon ${nf(v, 0)}`);
}
function skip() { if (run.state === 'running' && run.plan) nextStep(true); }
/* Opakuj: práve bežiaca časť sa predĺži o svoju pôvodnú dĺžku. Pásu sa nič neposiela, rýchlosť a sklon ostávajú.
   run.plan je potom kópia, pôvodný tréning zostáva v run.base. */
const durSay = s => [[Math.floor(s / 60), 'minútu', 'minúty', 'minút'], [s % 60, 'sekundu', 'sekundy', 'sekúnd']].filter(x => x[0]).map(x => `${x[0]} ${words(...x)}`).join(' ');
function again() {
  if (run.state !== 'running' || !run.plan) return;
  const i = run.step, add = run.base.steps[i].dur, dur = run.plan.steps[i].dur + add;
  if (dur > 14400) return msg('Táto časť sa už nedá predĺžiť.');
  run.plan = { ...run.plan, steps: run.plan.steps.map((s, k) => k === i ? { ...s, dur } : s) };
  run.changed = true; run.warn10 = false; run.beeped = 9;
  drawProf(); draw(); say(`Predĺžené o ${durSay(add)}.`); msg(`Časť „${run.seg.name}“ je predĺžená o ${hms(add)}.`); // potvrdenie nesmie obsahovať slovo povelu
}
$('bMinus').onclick = () => changeSpeed(-1); $('bPlus').onclick = () => changeSpeed(1);
$('bDown').onclick = () => changeIncl(-1); $('bUp').onclick = () => changeIncl(1);
$('bSkip').onclick = skip; $('bAgain').onclick = again;
$('bChoose').onclick = () => tab('plan');
$('bClear').onclick = () => { plan = null; draw(); };

/* ---------- hlasové povely ---------- */
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const CMDS = { // stop je prvý: má prednosť
  stop: ['Zastaviť pás (pauza)', 'stop, zastav', pause],
  faster: ['Rýchlosť o 0,2 km/h vyššie', 'pridaj, zrýchli, rýchlejšie', () => changeSpeed(.2)],
  slower: ['Rýchlosť o 0,2 km/h nižšie', 'uber, ber, uberaj, spomaľ, pomalšie', () => changeSpeed(-.2)],
  up: ['Sklon o 1 vyššie', 'hore', () => changeIncl(1)],
  down: ['Sklon o 1 nižšie', 'dole', () => changeIncl(-1)],
  skip: ['Preskočiť časť tréningu', 'preskoč, preskočiť, ďalej', skip],
  again: ['Zopakovať časť tréningu (predĺži ju o rovnaký čas)', 'opakuj, zopakuj, opakovať, ešte raz, predĺž', again],
};
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
const wordsOf = k => (set.words[k] || CMDS[k][1]).split(',').map(norm).filter(Boolean);
/* Krátka veta = povel, dlhšia je rozhovor alebo hudba. Stop platí aj z priebežného výsledku a pri opakovaní. */
function matchCmd(text, final) {
  const t = norm(text), w = t.split(' ');
  for (const k in CMDS) {
    if (k !== 'stop' && !final) continue;
    const hits = wordsOf(k).reduce((n, x) => n + (x.includes(' ') ? +` ${t} `.includes(` ${x} `) : w.filter(y => y === x).length), 0);
    if (hits && (w.length <= 4 || (k === 'stop' && hits > 1))) return k;
  }
  return null;
}
let rec = null, micWant = false, lastCmd = '', lastCmdAt = 0;
function micButton() { $('bMic').hidden = !Rec || set.mic === 'off'; $('bMic').className = rec ? 'on' : ''; $('bMic').textContent = rec ? 'Počúvam' : 'Mikrofón'; }
function micStop() { const r = rec; rec = null; try { r?.abort(); } catch {} micButton(); }
function micSync() { micWant = set.mic === 'on' && run.state !== 'idle'; if (micWant) { if (!rec) micStart(); } else micStop(); }
function voiceCmd(k) {
  // vlastný hlas a zdvojené výsledky; opakuj sa hovorí práve počas upozornenia, preto mu hlas aplikácie neprekáža
  if (k !== 'stop' && ((k !== 'again' && window.speechSynthesis?.speaking) || (k === lastCmd && Date.now() - lastCmdAt < (k === 'again' ? 3000 : 1500)))) return;
  lastCmd = k; lastCmdAt = Date.now(); log('Povel: ' + k); CMDS[k][2]();
}
const SERVICE = 'Skontrolujte v telefóne: Nastavenia → Aplikácie → Google → Povolenia → Mikrofón → Povoliť. V Obchode Play aktualizujte „Google“ a „Rozpoznávanie a syntéza reči od Googlu“. Potom reštartujte Chrome.';
const MIC_ERR = {
  'not-allowed': 'Rozpoznávanie reči nemá povolený mikrofón. ' + SERVICE,
  'service-not-allowed': 'Telefón nedovolil službu rozpoznávania reči. ' + SERVICE,
  'language-not-supported': 'Rozpoznávanie slovenčiny v telefóne nie je dostupné. ' + SERVICE,
  network: 'Rozpoznávanie reči sa nespojilo so serverom. Skontrolujte internet.',
  'audio-capture': 'Mikrofón je obsadený inou aplikáciou alebo chýba.',
  'no-speech': 'Mikrofón počúval, ale nezachytil reč. Skúste hlasnejšie.',
};
function micStart(test) {
  const out = t => { if (test) $('micOut').textContent = t; else msg(t); };
  if (!Rec) return out('Tento prehliadač nevie rozpoznávať reč. Použite Chrome.');
  micStop();
  const r = rec = new Rec(), done = new Set();
  let wait = 400, heard = false, failed = false, started = false;
  r.lang = 'sk-SK'; r.interimResults = true; r.maxAlternatives = 3; r.continuous = !test && set.mic === 'on';
  const guard = setTimeout(() => { // služba niekedy neohlási ani chybu
    if (rec !== r || started) return;
    log('Mikrofón: služba sa nespustila'); micWant = false; micStop(); out('Služba rozpoznávania reči sa nespustila. ' + SERVICE);
  }, 6000);
  r.onstart = () => { started = true; log('Mikrofón: počúva'); if (test) out('Počúvam. Povedzte „pridaj“.'); };
  r.onspeechstart = () => { log('Mikrofón: zachytená reč'); if (test && !heard) out('Počujem reč, rozpoznávam…'); };
  r.onresult = e => {
    if (rec !== r) return;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const x = e.results[i];
      if (done.has(i) || !x[0]?.transcript.trim()) continue; // Android posiela aj prázdne „konečné“ výsledky
      heard = true;
      let k = null; for (let j = 0; j < x.length && !k; j++) k = matchCmd(x[j].transcript, x.isFinal);
      if (test) out(`Počul som: „${x[0].transcript.trim()}“. ${k ? 'Povel: ' + CMDS[k][0] + '.' : x.isFinal ? 'Toto nie je povel.' : ''}`);
      if (x.isFinal) log('Počul som: ' + x[0].transcript);
      if (k) { done.add(i); if (!test) voiceCmd(k); }
    }
  };
  r.onerror = e => {
    log(`Mikrofón: ${e.error} ${e.message || ''}`);
    if (rec !== r) return;
    if (e.error === 'no-speech' && !test) return; // ticho počas tréningu nie je chyba
    failed = true; out(MIC_ERR[e.error] || `Rozpoznávanie reči zlyhalo (${e.error}). ${SERVICE}`);
    if (e.error === 'network' || e.error === 'audio-capture') wait = 5000;
    else if (e.error !== 'aborted') micWant = false;
    else wait = 3000;
  };
  r.onend = () => {
    clearTimeout(guard); log('Mikrofón: koniec');
    if (rec !== r) return;
    rec = null; micButton();
    if (test && !heard && !failed) out(started ? 'Počúvanie sa skončilo bez výsledku. Skúste to znova, a ak sa to zopakuje: ' + SERVICE : 'Služba rozpoznávania reči sa nespustila. ' + SERVICE);
    if (micWant && !test) setTimeout(() => { if (micWant && !rec) micStart(); }, wait);
  };
  try { r.start(); } catch (e) { clearTimeout(guard); rec = null; log('Mikrofón: ' + e.message); out('Rozpoznávanie reči sa nedá spustiť: ' + e.message); }
  micButton();
}
$('bMic').onclick = () => { if (set.mic === 'on') { micWant = !micWant; micWant ? micStart() : micStop(); } else rec ? micStop() : micStart(); };
/* Skúška po krokoch: najprv samotný mikrofón, potom služba rozpoznávania */
$('bMicTest').onclick = async () => {
  const out = t => { $('micOut').textContent = t; };
  micStop(); out('Skúšam mikrofón…'); log('Skúška mikrofónu');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('prehliadač nesprístupnil mikrofón');
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    log('Mikrofón v poriadku: ' + (s.getAudioTracks()[0]?.label || 'bez názvu'));
    s.getTracks().forEach(t => t.stop());
  } catch (e) {
    log(`Mikrofón: ${e.name} ${e.message}`);
    return out(e.name === 'NotAllowedError' ? 'Táto stránka nemá povolený mikrofón. V Chrome otvorte ⋮ → Nastavenia → Nastavenia webu → Mikrofón a medzi blokovanými povoľte silvinspac.github.io.' : `Mikrofón sa nedá použiť: ${e.message}`);
  }
  if ($('t-set').hidden) return;
  out('Mikrofón je v poriadku, spúšťam rozpoznávanie reči…');
  await sleep(300); // uvoľnenie mikrofónu pre službu
  if (!$('t-set').hidden) micStart(true);
};

/* ---------- tep ---------- */
const maxHr = () => set.max || (set.age ? 220 - set.age : 0);
const curHr = () => Date.now() - hrAt < 8000 ? hrNow : 0;
const ZONES = [[0, 'pokoj', 'var(--z0)'], [.5, 'zóna 1', 'var(--z1)'], [.6, 'zóna 2', 'var(--z2)'], [.7, 'zóna 3', 'var(--z3)'], [.8, 'zóna 4', 'var(--z4)'], [.9, 'zóna 5', 'var(--z5)']]; // farby sú v index.html podľa vzhľadu
const zoneOf = hr => maxHr() && hr ? ZONES.filter(z => hr / maxHr() >= z[0]).pop() : null;

/* ---------- vykreslenie ---------- */
/* Ak telefón obrazovku neotočí, panel sa otočí sám (trieda rot). */
function layout() {
  const land = innerWidth > innerHeight, rot = !land && set.wide;
  $('panel').classList.toggle('wide', land || rot);
  for (const i of ['panel', 'count']) $(i).classList.toggle('rot', rot);
}
function drawProf() { $('pProf').innerHTML = run.plan ? profile(run.plan, false, 44, Math.max(innerWidth, innerHeight) - 28) : ''; }
/* Farebné pozadie: modrá pomaly, oranžová stredne a zahriatie, červená rýchlo. Porovnáva sa s rýchlosťami v tréningu, bez tréningu s limitom. */
function tintOf() {
  if (run.state !== 'running') return 'none';
  const p = run.plan; if (p && /^(rozohr|zohr|zahr)/i.test(run.seg.name)) return 'mid';
  const a = p ? p.steps.map(s => s.speed) : [1, limit()], lo = Math.min(...a), hi = Math.max(...a);
  const q = hi - lo < .5 ? .5 : ((p ? run.seg.speed : tm?.speed || 0) - lo) / (hi - lo);
  return q < .45 ? 'slow' : q < .7 ? 'mid' : 'fast';
}
let pickKey = '';
$('pMsg').onclick = () => { $('pMsg').hidden = true; };
function draw() {
  const act = run.state !== 'idle', hr = curHr();
  $('panel').hidden = !act; document.body.style.overflow = act ? 'hidden' : '';
  if (!act) {
    if (hrDev) chip('cHr', 'Hodinky', hr ? `Tep ${hr}` : 'Pripojené, čakám na tep', true);
    const key = plan ? JSON.stringify(plan) : '-';
    if (key !== pickKey) { pickKey = key; $('pick').innerHTML = plan ? `<h1>${esc(plan.name)}</h1><div class="mut">${hms(total(plan))}, najviac ${nf(topSpeed(plan))} km/h, ${inclText(plan)}</div>${profile(plan)}` : '<h1>Voľný tréning</h1><div class="mut">Bez krokov, rýchlosť si meníte sami.</div>'; }
    $('bClear').hidden = !plan; $('bDemo').hidden = !!tm;
    return;
  }
  layout(); if (set.tint) $('panel').dataset.tint = tintOf(); else delete $('panel').dataset.tint;
  $('panel').classList.toggle('lit', set.tint && run.state === 'running');
  const v = tm?.speed || 0, z = zoneOf(hr), p = run.plan, running = run.state === 'running', c = running && ctl();
  $('vSpeed').textContent = nf(v); $('vTime').textContent = hms(Math.floor(run.t)); $('vDist').textContent = nf(run.dist / 1000, 2);
  $('vKcal').textContent = kcal() || '–'; $('vIncl').textContent = nf(tm?.incl || run.incl || 0, 0); $('vPace').textContent = v >= 1 ? hms(3600 / v) : '–';
  $('vHr').textContent = hr || '–'; $('zone').textContent = z ? z[1] : ''; $('hrBox').style.setProperty('--z', z ? z[2] : 'var(--tx)');
  const s = p?.steps[run.step], n = p?.steps[run.step + 1];
  const aim = run.goal ?? (s && !ctl() ? run.seg.speed : null);
  $('sTarget').textContent = aim !== null && Math.abs(aim - v) >= .1 ? `cieľ ${nf(aim)}` : '';
  $('sName').textContent = !running ? (run.state === 'paused' ? 'Pauza' : 'Čakám na pás') : s ? s.name : 'Voľný tréning';
  $('sLeft').textContent = s ? hms(Math.ceil(s.dur - run.st)) : hms(Math.floor(run.t));
  $('sIdx').textContent = s ? `krok ${run.step + 1} z ${p.steps.length}` : '';
  const T = p ? total(p) : 0, el = p ? p.steps.slice(0, run.step).reduce((a, x) => a + x.dur, 0) + run.st : 0;
  $('pTotal').textContent = p ? hms(Math.ceil(T - el)) : '';
  $('pNext').textContent = n ? `Potom: ${n.name}, ${nf(n.speed)} km/h${n.incl ? `, sklon ${nf(n.incl, 0)} %` : ''}` : p ? 'Posledný krok' : '';
  $('pPos').hidden = !p; $('pPos').style.width = (p ? el / T * 100 : 0) + '%';
  const can = !!tm && tm.canCtl;
  for (const b of ['bMinus', 'bPlus', 'bDown', 'bUp']) { $(b).hidden = !can || (b[1] !== 'M' && b[1] !== 'P' && !tm.iRange); $(b).disabled = !c; }
  for (const b of ['bSkip', 'bAgain']) { $(b).hidden = !p; $(b).disabled = !running; }
  const rs = can && (run.state === 'paused' || (running && run.hold));
  $('bPause').hidden = !can || rs; $('bPause').disabled = !running;
  $('bResume').hidden = !rs; $('bResume').textContent = running ? 'Znova riadiť pás' : 'Pokračovať';
  $('bStop').textContent = can ? 'STOP' : 'Ukončiť';
}
setInterval(() => { tick(); if (run.state !== 'idle' || !$('t-run').hidden) draw(); }, 250);

/* ---------- tréningy ---------- */
/* Graf tréningu: stĺpce sú rýchlosť, červená čiara sklon (vlastná mierka). S tap = true sa dá ťukať na jednotlivé časti. */
let grafId = 0;
function profile(p, tap = true, H = 80, W = Math.min(innerWidth, 640) - 32) {
  const T = total(p), m = Math.max(...p.steps.map(s => s.speed), 1), up = s => Math.max(0, s.incl || 0), top = Math.max(...p.steps.map(up)), id = 'gr' + ++grafId, f = v => +v.toFixed(2);
  let t = 0; const pts = [], info = [];
  const bars = p.steps.map(s => {
    const x = t / T * W, w = Math.max(s.dur / T * W - 1, .5), h = s.speed / m * H; t += s.dur;
    pts.push([x, t / T * W, H - 3 - up(s) / Math.max(8, top) * (H - 7)]);
    info.push([t / T, `${nf(s.speed)} km/h, sklon ${nf(s.incl || 0, s.incl % 1 ? 1 : 0)} %`, `${s.name}, ${hms(s.dur)}`]);
    const r = (hh, c) => `<rect x="${f(x)}" y="${f(H - h)}" width="${f(w)}" height="${f(hh)}" fill="${c}"/>`;
    return `<g>${r(h, `url(#${id})`)}${r(Math.min(h, H > 50 ? 3 : 2), '#ffb224')}</g>`;
  }).join('');
  let d = `M0 ${f(pts[0][2])}`;
  pts.forEach(([a, b, y], i) => {
    const n = pts[i + 1]; if (!n) { d += `L${f(b)} ${f(y)}`; return; }
    const dy = n[2] - y; if (!dy) return;
    const r = Math.min(6, Math.abs(dy) / 2, (b - a) / 2, (n[1] - n[0]) / 2), k = Math.sign(dy) * r;
    d += `L${f(b - r)} ${f(y)}Q${f(b)} ${f(y)} ${f(b)} ${f(y + k)}L${f(b)} ${f(n[2] - k)}Q${f(b)} ${f(n[2])} ${f(b + r)} ${f(n[2])}`;
  });
  const line = (c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  const svg = `<svg class="prof" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}"><stop offset="0" stop-color="#ffb224" stop-opacity=".62"/><stop offset="1" stop-color="#ffb224" stop-opacity=".08"/></linearGradient></defs>${bars}${top ? line('#10151a', 5) + line('#ff4d4f', 2.5) : ''}</svg>`;
  return tap ? `<div class="graf" tabindex="0" role="group" aria-label="Graf tréningu, šípkami prejdete jednotlivé časti" data-b="${esc(JSON.stringify(info))}">${svg}<div class="bub" aria-live="polite" hidden><b></b><span></span></div></div>` : svg;
}
/* Bublina s rýchlosťou a sklonom časti; i = -1 ju zavrie. Otvorená je najviac jedna. */
function grafSel(g, i) {
  for (const o of document.querySelectorAll('.graf.sel')) if (o !== g || i < 0) { o.classList.remove('sel'); o.querySelector('.bub').hidden = true; delete o.dataset.i; }
  if (!g || i < 0 || +g.dataset.i === i) return;
  const b = JSON.parse(g.dataset.b), u = g.querySelector('.bub'), a = i ? b[i - 1][0] : 0;
  g.dataset.i = i; g.classList.add('sel');
  g.querySelectorAll('g').forEach((x, n) => x.classList.toggle('on', n === i));
  u.hidden = false; u.style.left = 0; u.children[0].textContent = b[i][1]; u.children[1].textContent = b[i][2];
  u.style.left = clamp((a + b[i][0]) / 2 * g.clientWidth - u.offsetWidth / 2, 0, Math.max(0, g.clientWidth - u.offsetWidth)) + 'px';
}
const grafAt = (g, e) => { const r = g.getBoundingClientRect(), q = (e.clientX - r.left) / r.width, b = JSON.parse(g.dataset.b), i = b.findIndex(x => q < x[0]); return i < 0 ? b.length - 1 : i; };
let grafDrag = null, grafMoved = false;
document.addEventListener('pointerdown', e => { const g = e.target.closest?.('.graf'); grafMoved = false; grafDrag = g && { g, x: e.clientX }; });
document.addEventListener('pointermove', e => { if (!grafDrag || (!grafMoved && Math.abs(e.clientX - grafDrag.x) < 8)) return; grafMoved = true; grafSel(grafDrag.g, grafAt(grafDrag.g, e)); });
for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => { grafDrag = null; });
document.addEventListener('click', e => {
  if (grafMoved) { grafMoved = false; return; } // koniec ťahania po grafe
  const g = e.target.closest?.('.graf'), i = g ? grafAt(g, e) : -1;
  grafSel(g, g && +g.dataset.i === i ? -1 : i);
});
document.addEventListener('keydown', e => {
  const g = e.target.closest?.('.graf'), k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!g) return;
  if (e.key === 'Escape') grafSel(g, -1);
  if (k) { e.preventDefault(); grafSel(g, clamp(+(g.dataset.i ?? -1) + k, 0, JSON.parse(g.dataset.b).length - 1)); }
});
/* Koľkokrát a kedy naposledy sa tréning cvičil. Staršie záznamy nemajú pid, tie sa hľadajú podľa názvu. */
function usage(p) {
  const a = hist.filter(h => !h.demo && (h.pid ? h.pid === p.id : h.name === p.name));
  return { n: a.length, last: Math.max(0, ...a.map(h => h.at)) };
}
const byName = (a, b) => a.p.name.localeCompare(b.p.name, 'sk', { numeric: true });
const SORTS = {
  used: ['Najčastejšie používané', (a, b) => b.n - a.n || b.last - a.last],
  last: ['Naposledy cvičené', (a, b) => b.last - a.last],
  name: ['Názov (A – Z)', byName],
  short: ['Dĺžka: od najkratšieho', (a, b) => a.t - b.t],
  long: ['Dĺžka: od najdlhšieho', (a, b) => b.t - a.t],
  slow: ['Najvyššia rýchlosť: od najpomalšieho', (a, b) => a.v - b.v],
  fast: ['Najvyššia rýchlosť: od najrýchlejšieho', (a, b) => b.v - a.v],
};
const LENS = { '': 'Každá dĺžka', a: 'Do 20 minút', b: '20 až 30 minút', c: 'Nad 30 minút' };
const INCS = { '': 'So sklonom aj bez', y: 'So sklonom', n: 'Bez sklonu' };
let flt = { len: '', inc: '', lim: false }; // filtre platia do zatvorenia aplikácie, zoradenie sa pamätá
const isFav = id => (set.fav || []).includes(id);
function planOk({ p, t, v }) {
  const inc = p.steps.some(s => s.incl > 0);
  return (!flt.len || flt.len === (t <= 1200 ? 'a' : t <= 1800 ? 'b' : 'c')) && (!flt.inc || (flt.inc === 'y') === inc) && (!flt.lim || v <= set.limit);
}
/* Krátky opis priebehu. Zahriatie a ochladenie sa poznajú podľa názvu krokov, stred podľa rýchlostí a sklonu. */
function describe(p) {
  const st = p.steps, sp = v => nf(v, v % 1 ? 1 : 0), inc = s => s.incl || 0, sum = a => a.reduce((n, s) => n + s.dur, 0);
  const tm = s => s < 60 ? `${s} s` : s % 60 ? `${hms(s)} min` : `${s / 60} min`, same = (a, f) => a.every(s => f(s) === f(a[0]));
  let i = 0, j = st.length;
  while (i < j && /^(rozohr|zohr|zahr)/i.test(st[i].name)) i++;
  while (j > i && /^(vychlad|ochlad)/i.test(st[j - 1].name)) j--;
  const w = st.slice(0, i), m = st.slice(i, j), c = st.slice(j), out = [];
  if (w.length) out.push(`${w[0].name} ${tm(sum(w))}`);
  if (m.length) {
    const V = m.map(s => s.speed), a = m.filter((_, k) => k % 2 === 0), b = m.filter((_, k) => k % 2), top = Math.max(...m.map(inc));
    let grade = top ? (same(m, inc) ? `sklon ${sp(top)} %` : `sklon do ${sp(top)} %`) : '';
    const from = m.findIndex(s => inc(s) > 0);
    if (from > 0 && same(m.slice(from), inc)) grade = `od ${Math.round((sum(w) + sum(m.slice(0, from))) / 60)}. min sklon ${sp(top)} %`;
    const pk = V.indexOf(Math.max(...V)), mono = V.every((v, k) => !k || (k <= pk ? v > V[k - 1] : v < V[k - 1]));
    const even = same(a, s => s.dur) && same(b, s => s.dur);
    if (m.length === 1) out.push(`${m[0].name.toLowerCase()} ${tm(m[0].dur)} ${sp(V[0])} km/h`);
    else if (m.length > 3 && same(a, s => s.speed) && same(b, s => s.speed) && V[0] !== V[1]) {
      const [x, y] = V[0] > V[1] ? ['rýchlo', 'voľne'] : ['voľne', 'rýchlo'], t = s => even ? `${tm(s.dur)} ` : '';
      out.push(`${a.length}× ${x} ${t(a[0])}${sp(V[0])} a ${y} ${t(b[0])}${sp(V[1])} km/h`);
    } else if (m.length > 3 && even && same(m, s => s.speed) && same(a, inc) && same(b, inc) && inc(a[0]) !== inc(b[0])) {
      const t = s => `${tm(s.dur)} ${inc(s) ? `do kopca ${sp(inc(s))} %` : 'rovina'}`;
      out.push(`${a.length}× ${t(a[0])} a ${t(b[0])}`); grade = '';
    } else if (mono) out.push(`postupne ${[...new Set([0, pk, V.length - 1])].map(k => sp(V[k])).join(' → ')} km/h${same(m, s => s.dur) ? ` po ${tm(m[0].dur)}` : ''}`);
    else out.push(`${m.length} ${words(m.length, 'časť', 'časti', 'častí')}, ${same(m, s => s.speed) ? '' : `${sp(Math.min(...V))} až `}${sp(Math.max(...V))} km/h`);
    if (grade) out.push(grade);
  }
  if (c.length) out.push(`${c.at(-1).name.toLowerCase()} ${tm(sum(c))}`);
  const r = out.join(', ');
  return r.charAt(0).toUpperCase() + r.slice(1);
}
function drawPlans() {
  $('editor').hidden = true; $('planList').hidden = false;
  const sort = SORTS[set.sort] ? set.sort : 'used', opts = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${Array.isArray(l) ? l[0] : l}</option>`).join('');
  const every = [...mine.map(p => ({ p, own: true })), ...PRESETS.map(p => ({ p }))].filter(x => kindOf(x.p) === planKind).map(x => ({ ...x, ...usage(x.p), t: total(x.p), v: topSpeed(x.p) }));
  const list = every.filter(planOk).sort((a, b) => SORTS[sort][1](a, b) || byName(a, b)), hidden = every.length - list.length;
  const part = (title, a, none = '') => a.length ? `<h2>${title}</h2>${a.map(x => it(x.p, x.own, x)).join('')}` : none && `<h2>${title}</h2>${none}`;
  const it = (p, own, u) => {
    const mx = Math.max(...p.steps.map(s => s.speed)), fav = isFav(p.id);
    return `<div class="item"><div class="ihead"><h3>${esc(p.name)}</h3>${u.n ? `<span class="mut cnt">Cvičené ${u.n}×</span>` : ''}<button data-a="fav" data-id="${p.id}" class="star${fav ? ' on' : ''}" aria-pressed="${fav}" aria-label="Obľúbený tréning">${fav ? '★' : '☆'}</button></div><div class="mut">${hms(total(p))}, najviac ${nf(mx)} km/h, ${inclText(p)}${mx > set.limit ? `. Je to nad váš limit ${nf(set.limit)} km/h, pred štartom si vyberiete úpravu` : ''}</div><div class="desc">${esc(describe(p))}</div>${profile(p, true, 46)}
    <div class="row"><button class="pri" data-a="use" data-id="${p.id}">Vybrať</button><button data-a="edit" data-id="${p.id}">${own ? 'Upraviť' : 'Kopírovať a upraviť'}</button>${own ? `<button data-a="del" data-id="${p.id}">Zmazať</button>` : ''}</div></div>`;
  };
  $('planList').innerHTML = `<h1>Tréningy</h1><div class="row"><button class="pri" data-a="new">Nový tréning</button><button data-a="gen">Nové intervaly</button></div>
    <div class="row seg" style="margin-top:16px">${[['walk', 'Chôdza'], ['run', 'Beh']].map(([k, l]) => `<button data-a="kind" data-id="${k}" class="${k === planKind ? 'on' : ''}" aria-pressed="${k === planKind}">${l}</button>`).join('')}</div>
    <label style="margin-top:14px">Zoradiť podľa<select data-f="sort">${opts(SORTS, sort)}</select></label>
    <div class="row"><label>Dĺžka<select data-f="len">${opts(LENS, flt.len)}</select></label><label>Sklon<select data-f="inc">${opts(INCS, flt.inc)}</select></label></div>
    <label class="chk" style="margin-top:0"><input type="checkbox" data-f="lim"${flt.lim ? ' checked' : ''}>Len do môjho limitu ${nf(set.limit)} km/h</label>
    ${hidden ? `<div class="row" style="align-items:center"><span class="mut">Filter skryl: ${hidden}</span><button data-a="nofilter">Zrušiť filtre</button></div>` : ''}
    ${part('Obľúbené', list.filter(x => isFav(x.p.id)))}${part('Moje', list.filter(x => x.own && !isFav(x.p.id)), every.some(x => x.own) ? '' : '<p class="mut">Tu zatiaľ nemáte vlastný tréning. Vytvorte nový, alebo si skopírujte hotový.</p>')}${part('Hotové', list.filter(x => !x.own && !isFav(x.p.id)))}`;
}
$('planList').onchange = e => {
  const k = e.target.dataset.f; if (!k) return;
  if (k === 'sort') { set.sort = e.target.value; save('set', set); } else flt[k] = k === 'lim' ? e.target.checked : e.target.value;
  drawPlans();
};
let ed = null;
$('planList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.dataset.id, own = mine.find(p => p.id === id), p = own || PRESETS.find(x => x.id === id);
  if (b.dataset.a === 'kind') { planKind = id; drawPlans(); }
  if (b.dataset.a === 'nofilter') { flt = { len: '', inc: '', lim: false }; drawPlans(); }
  if (b.dataset.a === 'fav') { set.fav = isFav(id) ? set.fav.filter(x => x !== id) : [...(set.fav || []), id]; save('set', set); drawPlans(); }
  if (b.dataset.a === 'use') { if (run.state !== 'idle') { tab('run'); return msg('Najprv ukončite prebiehajúci tréning.'); } plan = p; tab('run'); }
  if (b.dataset.a === 'edit') { ed = structuredClone(p); ed.kind = kindOf(p); if (!own) { ed.id = 'm' + Date.now(); ed.name += ' (moje)'; } drawEd(); }
  if (b.dataset.a === 'del' && confirm(`Zmazať tréning „${p.name}“?`)) { mine = mine.filter(x => x !== p); if (plan === p) plan = null; save('plans', mine); drawPlans(); }
  if (b.dataset.a === 'new') { ed = { id: 'm' + Date.now(), kind: planKind, name: 'Môj tréning', steps: planKind === 'walk' ? [S('Rozohriatie', 5, 3.5), S('Chôdza', 10, 5), S('Vychladnutie', 5, 3)] : [S('Rozohriatie', 5, 4.5), S('Beh', 10, 7), S('Vychladnutie', 5, 4)] }; drawEd(); }
  if (b.dataset.a === 'gen') drawGen();
};
function drawGen() {
  const w = planKind === 'walk';
  const f = (id, l, v) => `<label>${l}<input id="${id}" inputmode="decimal" value="${v}"></label>`;
  $('planList').hidden = true; $('editor').hidden = false;
  $('editor').innerHTML = `<h1>Nové intervaly</h1>
   <div class="row">${f('g1', 'Rozohriatie (min)', 5)}${f('g2', 'km/h', w ? '3,5' : '4,5')}</div>
   <div class="row">${f('g3', 'Rýchlo (s)', 60)}${f('g4', 'km/h', w ? '5,5' : '8')}</div>
   <div class="row">${f('g5', 'Voľne (s)', 90)}${f('g6', 'km/h', w ? '4' : '5')}</div>
   ${f('g7', 'Počet opakovaní', 8)}
   <div class="row">${f('g8', 'Vychladnutie (min)', 5)}${f('g9', 'km/h', w ? '3' : '4')}</div>
   <p class="row"><button data-a="cancel">Zrušiť</button><button class="pri" data-a="make">Vytvoriť</button></p>`;
}
function drawEd() {
  $('planList').hidden = true; $('editor').hidden = false;
  $('editor').innerHTML = `<h1>Úprava tréningu</h1><label>Názov<input id="eName" maxlength="60" value="${esc(ed.name)}"></label>
  <label>Skupina<select id="eKind"><option value="walk"${ed.kind === 'walk' ? ' selected' : ''}>Chôdza</option><option value="run"${ed.kind === 'run' ? ' selected' : ''}>Beh</option></select></label>
  <p class="mut" id="eSum">Spolu ${hms(total(ed))}</p>
  ${ed.steps.map((s, i) => `<div class="st" data-i="${i}"><label>Krok ${i + 1}<input data-k="name" maxlength="40" value="${esc(s.name)}"></label>
   <div class="f"><label>min<input data-k="m" inputmode="numeric" value="${Math.floor(s.dur / 60)}"></label><label>s<input data-k="s" inputmode="numeric" value="${s.dur % 60}"></label><label>km/h<input data-k="speed" inputmode="decimal" value="${nf(s.speed)}"></label><label>sklon %<input data-k="incl" inputmode="decimal" value="${nf(s.incl || 0, s.incl % 1 ? 1 : 0)}"></label></div>
   <div class="row b"><button data-a="up" aria-label="Posunúť vyššie">Vyššie</button><button data-a="down" aria-label="Posunúť nižšie">Nižšie</button><button data-a="dup">Kópia</button><button data-a="rm">Zmazať</button></div></div>`).join('')}
  <button data-a="add">Pridať krok</button><p class="row"><button data-a="cancel">Zrušiť</button><button class="pri" data-a="save">Uložiť</button></p><p id="eErr" class="mut" role="alert"></p>`;
}
function readEd() {
  ed.name = $('eName').value.trim() || 'Môj tréning'; ed.kind = $('eKind').value;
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
    ed = { id: 'm' + Date.now(), kind: planKind, name: `Intervaly ${g(7)}×${g(3)} s`, steps: [S('Rozohriatie', g(1), g(2)), ...rep(clamp(Math.round(g(7)), 1, 50), S('Rýchlo', g(3) / 60, g(4)), S('Voľne', g(5) / 60, g(6))), S('Vychladnutie', g(8), g(9))].filter(s => s.dur > 0) };
    return drawEd();
  }
  readEd();
  const st = ed.steps, i = +e.target.closest('.st')?.dataset.i;
  if (a === 'save') {
    const k = st.findIndex(badStep);
    if (!st.length || k >= 0) { $('eErr').textContent = st.length ? `Krok ${k + 1}: ${badStep(st[k])}.` : 'Pridajte aspoň jeden krok.'; return; }
    const fromDraft = ed.draft; delete ed.draft;
    const j = mine.findIndex(p => p.id === ed.id); if (j < 0) mine.unshift(ed); else mine[j] = ed;
    if (plan?.id === ed.id) plan = ed; planKind = ed.kind;
    if (!save('plans', mine)) alert('Tréning sa nepodarilo uložiť.'); else if (fromDraft) endDraft();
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
  return `<div class="mut">${label}, najviac ${nf(hi, k === 1 ? 1 : 0)}</div><svg class="prof" style="height:70px" viewBox="0 0 100 50" preserveAspectRatio="none" role="img" aria-label="${label}"><polyline fill="none" style="stroke:${color}" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map(p => `${(p[0] / T * 100).toFixed(2)},${(48 - (p[k] - lo) / (hi - lo || 1) * 46).toFixed(2)}`).join(' ')}"/></svg>`;
}
/* Súhrn za obdobie. Ukážky z virtuálneho pásu sa do súčtov nepočítajú. */
const PERIODS = { week: 'Týždeň', month: 'Mesiac', year: 'Rok', all: 'Všetko' };
const METRICS = { t: ['Čas', 'min', h => h.t / 60, 0], dist: ['Vzdialenosť', 'km', h => h.dist / 1000, 2], kcal: ['Kalórie', 'kcal', h => h.kcal || 0, 0], steps: ['Kroky', 'krokov', h => h.steps || 0, 0] };
const big = n => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
let hPer = load('hPer', 'month'), hOff = 0, hMet = 't', hSel = null;
if (!PERIODS[hPer]) hPer = 'month';
function buckets() {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth(), day = (d, o) => d.toLocaleDateString('sk', o), res = [];
  const add = (a, b, label, full) => res.push({ a: +a, b: +b, label, full });
  let title;
  if (hPer === 'week' || hPer === 'month') {
    const w = hPer === 'week', a = w ? new Date(y, m, n.getDate() - (n.getDay() + 6) % 7 + 7 * hOff) : new Date(y, m + hOff, 1);
    const at = i => new Date(a.getFullYear(), a.getMonth(), a.getDate() + i), cnt = w ? 7 : new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate();
    for (let i = 0; i < cnt; i++) add(at(i), at(i + 1), w ? ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'][i] : i % 6 ? '' : `${i + 1}.`, day(at(i), { weekday: 'long', day: 'numeric', month: 'long' }));
    title = w ? `${day(at(0), { day: 'numeric', month: 'numeric' })} – ${day(at(6), { day: 'numeric', month: 'numeric', year: 'numeric' })}` : day(a, { month: 'long', year: 'numeric' });
  } else {
    const real = hist.filter(h => !h.demo), f = new Date(Math.min(Date.now(), ...real.map(h => h.at)));
    const months = (y - f.getFullYear()) * 12 + m - f.getMonth() + 1;
    if (hPer === 'all' && months > 24) for (let i = f.getFullYear(); i <= y; i++) add(new Date(i, 0, 1), new Date(i + 1, 0, 1), String(i), String(i));
    else {
      const yr = hPer === 'year', a = yr ? new Date(y + hOff, 0, 1) : f, cnt = yr ? 12 : months, skip = Math.ceil(cnt / 12);
      for (let i = 0; i < cnt; i++) { const d = new Date(a.getFullYear(), a.getMonth() + i, 1); add(d, new Date(d.getFullYear(), d.getMonth() + 1, 1), i % skip ? '' : yr ? String(i + 1) : `${d.getMonth() + 1}/${d.getFullYear() % 100}`, day(d, { month: 'long', year: 'numeric' })); }
    }
    title = hPer === 'year' ? String(y + hOff) : 'Všetky tréningy';
  }
  return { title, list: res };
}
const sumH = a => ({ n: a.length, t: a.reduce((x, h) => x + h.t, 0), dist: a.reduce((x, h) => x + h.dist, 0), kcal: a.reduce((x, h) => x + (h.kcal || 0), 0), steps: a.reduce((x, h) => x + (h.steps || 0), 0), est: a.some(h => h.est) });
const words = (n, a, b, c) => n === 1 ? a : n > 1 && n < 5 ? b : c;
function drawSum() {
  const { title, list } = buckets(), [name, unit, val, dec] = METRICS[hMet];
  const inn = (h, b) => h.at >= b.a && h.at < b.b, span = { a: list[0].a, b: list.at(-1).b };
  const all = hist.filter(h => inn(h, span)), real = all.filter(h => !h.demo), s = sumH(real);
  const v = list.map(b => real.filter(h => inn(h, b)).reduce((x, h) => x + val(h), 0)), hi = Math.max(...v);
  const p = 10 ** Math.floor(Math.log10(hi / 4 || 1)), step = [1, 2, 5, 10].map(k => k * p).find(k => hi / k <= 4) || 1, top = hi ? Math.ceil(hi / step - 1e-9) * step : 1;
  const ticks = hi ? Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) : [0];
  const tile = (k, big, u) => `<button data-hm="${k}" class="${k === hMet ? 'on' : ''}" aria-pressed="${k === hMet}"><span class="num">${big}</span> <span class="mut">${u}</span></button>`;
  const b = list[hSel], d = b && sumH(real.filter(h => inn(h, b)));
  $('hSum').innerHTML = `<div class="row seg">${Object.entries(PERIODS).map(([k, l]) => `<button data-hp="${k}" class="${k === hPer ? 'on' : ''}" aria-pressed="${k === hPer}">${l}</button>`).join('')}</div>
   <div class="hnav"><button data-ho="-1" aria-label="Predošlé obdobie"${hPer === 'all' ? ' hidden' : ''}>‹</button><b>${title}</b><button data-ho="1" aria-label="Ďalšie obdobie"${hPer === 'all' ? ' hidden' : ''}${hOff >= 0 ? ' disabled' : ''}>›</button></div>
   <div class="htiles">${tile('t', hms(s.t), 'čas')}${tile('dist', nf(s.dist / 1000, 2), 'km')}${tile('kcal', big(s.kcal), 'kcal')}${hist.some(h => h.steps) ? tile('steps', (s.est ? '≈' : '') + big(s.steps), 'krokov') : ''}</div>
   <div class="mut">${s.n} ${words(s.n, 'tréning', 'tréningy', 'tréningov')}. V grafe: ${name.toLowerCase()}${hMet === 'steps' ? '' : ` (${unit})`}</div>
   <div class="hplot"><div class="hgrid" aria-hidden="true">${ticks.map(x => `<i style="bottom:${x / top * 100}%"><span>${nf(x, step < 1 ? Math.ceil(-Math.log10(step)) : 0)}</span></i>`).join('')}</div>
   <div class="hbars">${list.map((q, i) => `<button data-hb="${i}" class="${i === hSel ? 'on' : ''}" aria-label="${q.full}: ${nf(v[i], dec)} ${unit}"><i style="height:${v[i] / top * 100}%"></i></button>`).join('')}</div>
   <div class="hx" aria-hidden="true">${list.map(q => `<span>${q.label}</span>`).join('')}</div></div>
   <p class="mut" role="status">${b ? `<b>${b.full}</b>: ${d.n ? `${hms(d.t)}, ${nf(d.dist / 1000, 2)} km, ${d.kcal} kcal${d.steps ? `, ${d.est ? '≈' : ''}${big(d.steps)} krokov` : ''}` : 'bez tréningu'}` : hi ? 'Ťuknite na stĺpec a uvidíte podrobnosti.' : 'V tomto období nie je žiadny tréning.'}${all.length > real.length ? '<br>Ukážky z virtuálneho pásu sa do súhrnu nepočítajú.' : ''}</p>`;
  return b || span;
}
$('hSum').onclick = e => {
  const x = e.target.closest('button')?.dataset; if (!x) return;
  if (x.hp) { hPer = x.hp; hOff = 0; hSel = null; save('hPer', hPer); }
  if (x.ho) { hOff = Math.min(0, hOff + +x.ho); hSel = null; }
  if (x.hm) hMet = x.hm;
  if (x.hb) hSel = hSel === +x.hb ? null : +x.hb;
  drawHist();
};
function drawHist() {
  const r = drawSum();
  $('hist').innerHTML = hist.map((h, i) => h.at < r.a || h.at >= r.b ? '' : `<div class="item"><h3>${esc(h.name)}${h.demo ? ' (ukážka)' : ''}</h3><div class="mut">${new Date(h.at).toLocaleString('sk', { dateStyle: 'medium', timeStyle: 'short' })}</div>
   <div>${hms(h.t)}, ${nf(h.dist / 1000, 2)} km, priemer ${nf(h.t ? h.dist / h.t * 3.6 : 0)} km/h${h.kcal ? `, ${h.kcal} kcal` : ''}${h.hr ? `, tep ${h.hr} (max ${h.hrMax})` : ''}${h.steps ? `, ${h.est ? '≈' : ''}${big(h.steps)} krokov` : ''}</div>
   <details><summary class="mut" style="padding:10px 0">Priebeh</summary>${chart(h.s, 1, 'var(--bar)', 'Rýchlosť km/h')}${chart(h.s, 2, 'var(--hr)', 'Tep')}<button data-i="${i}">Zmazať záznam</button></details></div>`).join('') || (hist.length ? '' : '<p class="mut">Tu sa objavia dokončené tréningy.</p>');
}
$('hist').onclick = e => { const i = e.target.dataset.i; if (i !== undefined && confirm('Zmazať tento záznam?')) { hist.splice(i, 1); save('hist', hist); drawHist(); } };

/* ---------- váha ----------
   ETA VITAL (služba 0xFFB0) posiela cez FFB2 správy AC 02 a b c d typ súčet. Aplikácia iba počúva, do váhy nič nezapisuje.
   typ CE = hmotnosť sa ešte mení, CA = ustálená (a, b = stotiny kg), CB = odpor tela (FD 01 c d) */
let wts = load('wts', []), wSel = 0, wMet = 'w', wOpen = false, weigh = null, wOld = null;
const ETA = { kg: ['Hmotnosť (kg)', 30, 250], fat: ['Tuk, BFR (%)', 3, 70], musc: ['Svalová hmota (kg)', 5, 120], bone: ['Hmotnosť kostí (kg)', 1, 8], bmr: ['BMR (kcal)', 500, 5000], visc: ['Viscerálny tuk', 1, 60], met: ['Metabolický vek', 10, 99] };
/* Tuk, vodu a ostatné váha nemeria. Odhad vychádza z jedného merania opísaného z aplikácie ETA a zo zmeny hmotnosti;
   koeficienty sedia so štyrmi meraniami z ETA. Ďaleko od vzoru sa radšej nič neukáže. */
function bodyOf(kg) {
  const r = { w: kg }, e = set.eta;
  if (set.h) r.b = kg / (set.h / 100) ** 2;
  if (!e?.kg || !e.fat || Math.abs(kg - e.kg) > 15) return r;
  const x = kg - e.kg, lean = e.kg * (1 - e.fat / 100) + .21 * x;
  r.f = (1 - lean / kg) * 100; r.v = 73 * lean / kg; r.fk = kg - lean; r.l = lean; r.s = r.f * .866;
  if (e.musc) r.m = e.musc;
  if (e.bmr) r.k = e.bmr + 13 * x;
  if (e.bone) { r.o = e.bone; r.p = lean * .27 - e.bone; }
  if (e.visc) r.i = Math.max(1, Math.round(e.visc + .5 * x));
  if (e.met) r.a = e.met;
  return r;
}
const WM = { w: ['Hmotnosť', 'kg', 1], f: ['Tuk', '%', 1], v: ['Voda', '%', 1], m: ['Svaly', 'kg', 1], b: ['BMI', '', 1], k: ['Pokojový výdaj', 'kcal', 0] };
const WX = { fk: ['Hmotnosť tuku', ' kg', 1], l: ['Hmotnosť bez tuku', ' kg', 1], s: ['Podkožný tuk', ' %', 1], i: ['Viscerálny tuk', '', 0], o: ['Kosti', ' kg', 1], p: ['Bielkoviny', ' kg', 1], a: ['Metabolický vek', '', 0] };
const wDay = at => new Date(at).toLocaleDateString('sk', { day: 'numeric', month: 'numeric' });
const wList = () => wts.slice(0, 30).reverse(); // graf: najviac 30 posledných meraní, od najstaršieho
function wPoints() {
  const l = wList(), v = l.map(q => bodyOf(q.kg)[wMet] ?? null), ok = v.filter(x => x !== null), lo = Math.min(...ok), hi = Math.max(...ok), a = l[0].at, T = l.at(-1).at - a || 1;
  return { lo, hi, pts: l.map((q, i) => ({ x: 14 + (q.at - a) / T * 240, y: v[i] === null ? null : hi === lo ? 50 : 16 + (hi - v[i]) / (hi - lo) * 68, i: l.length - 1 - i })) };
}
function wChart() {
  if (wts.length < 2) return '';
  const { lo, hi, pts } = wPoints(), dc = WM[wMet][2], p = pts.filter(q => q.y !== null), s = p.find(q => q.i === wSel);
  const lab = (y, v) => `<text x="298" y="${y + 4}" text-anchor="end">${nf(v, dc)}</text>`;
  return `<div class="mut">Graf: ${WM[wMet][0].toLowerCase()}${WM[wMet][1] ? ` (${WM[wMet][1]})` : ''}${wts.length > 30 ? ', posledných 30 meraní' : ''}</div>
   <svg id="wGraf" viewBox="0 0 300 110" tabindex="0" role="group" aria-label="Graf meraní, šípkami prejdete jednotlivé dni"><polyline points="${p.map(q => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')}"/>${p.map(q => `<circle cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="${q.i === wSel ? 6 : p.length > 15 ? 2 : 4}" class="${q.i === wSel ? 'on' : ''}"/>`).join('')}${lab(hi === lo ? 50 : 16, hi)}${hi === lo ? '' : lab(84, lo)}${s ? `<text x="${clamp(s.x, 20, 260)}" y="107" text-anchor="middle">${wDay(wts[wSel].at)}</text>` : ''}</svg>`;
}
function drawW() {
  if (weigh) {
    $('wView').innerHTML = `<div class="mut" id="wHint" role="status">${esc(weigh.hint)}</div><div><span class="num wkg" id="wKg">${weigh.kg ? nf(weigh.kg) : '–'}</span> kg</div><button data-w="stop" class="big">Zrušiť váženie</button>`;
    return;
  }
  wSel = clamp(wSel, 0, Math.max(0, wts.length - 1));
  const q = wts[wSel], go = '<button data-w="go" class="pri big">Odvážiť sa</button>';
  if (!q) { $('wView').innerHTML = `<p>Zatiaľ tu nie je žiadne meranie.</p>${go}`; return; }
  const b = bodyOf(q.kg), p = wts[wSel + 1], df = p ? Math.round((r1(q.kg) - r1(p.kg)) * 10) / 10 : 0;
  if (b[wMet] === undefined) wMet = 'w';
  const more = Object.entries(WX).filter(([k]) => b[k] !== undefined).map(([k, [l, u, dc]]) => `<div class="wrow"><span>${l}</span><span>${nf(b[k], dc)}${u}</span></div>`).join('');
  const hint = !set.h ? 'BMI sa ukáže po vyplnení výšky v Nastaveniach.' : !set.eta?.kg || !set.eta.fat ? 'Tuk, voda a ďalšie hodnoty sa ukážu po opísaní jedného merania z aplikácie ETA v Nastaveniach.' : b.f === undefined ? 'Hmotnosť je príliš ďaleko od merania z aplikácie ETA, preto sa ostatné hodnoty neodhadujú.' : 'Váha posiela len hmotnosť. Ostatné hodnoty sú odhad podľa merania z aplikácie ETA.';
  $('wView').innerHTML = `<div class="mut">${new Date(q.at).toLocaleString('sk', { dateStyle: 'medium', timeStyle: 'short' })}</div><div><span class="num wkg">${nf(q.kg)}</span> kg</div>
   <div class="mut">${p ? df ? `${df > 0 ? '+' : '−'}${nf(Math.abs(df))} kg od ${wDay(p.at)}` : `rovnako ako ${wDay(p.at)}` : 'prvé meranie'}</div>${go}${wChart()}
   <div class="wtiles">${Object.entries(WM).filter(([k]) => b[k] !== undefined).map(([k, [l, u, dc]]) => `<button data-wm="${k}" class="${k === wMet ? 'on' : ''}" aria-pressed="${k === wMet}"><span class="num">${nf(b[k], dc)}${u === '%' ? ' %' : ''}</span>${l}</button>`).join('')}</div>
   <p class="mut">${hint}</p><details${wOpen ? ' open' : ''}><summary class="mut" style="padding:10px 0">Ďalšie hodnoty</summary>${more}<button data-w="del" style="margin-top:12px">Zmazať toto meranie</button></details>`;
}
function weighOff(s) { if (!s?.live) return; s.live = false; clearTimeout(s.timer); try { s.dev.gatt.disconnect(); } catch {} }
function weighEnd(hint) { const s = weigh; weigh = null; weighOff(s); $('wMsg').hidden = !hint; $('wMsg').textContent = hint || ''; if (!$('t-w').hidden) drawW(); }
function weighHint(s, t) { s.hint = t; if (weigh === s && $('wHint')) $('wHint').textContent = t; }
async function weighData(s, dv) {
  if (!s.live || dv.byteLength !== 8 || dv.getUint8(0) !== 0xac || dv.getUint8(1) !== 2) return;
  let sum = 0; for (let i = 2; i < 7; i++) sum += dv.getUint8(i);
  if ((sum & 255) !== dv.getUint8(7)) return;
  const type = dv.getUint8(6), kg = dv.getUint16(2) / 100;
  if (type === 0xcb && dv.getUint16(2) === 0xfd01 && s.rec) { s.rec.z = dv.getUint16(4); save('wts', wts); return weighOff(s); }
  if (s.done || (type !== 0xce && type !== 0xca)) return;
  s.kg = kg; if (weigh === s && $('wKg')) $('wKg').textContent = kg ? nf(kg) : '–';
  if (type !== 0xca || kg < 10) return;
  s.done = true; log(`Váha: ${nf(kg, 2)} kg`); beep();
  const last = wts[0];
  if (last && Math.abs(kg - last.kg) > 10 && await ask('Je to vaše meranie?', `Váha ukázala ${nf(kg)} kg, naposledy to bolo ${nf(last.kg)} kg.`, [['yes', 'Áno, uložiť'], ['x', 'Neukladať']]) !== 'yes') return weighEnd('Meranie sa neuložilo.');
  s.rec = { at: Date.now(), kg }; wts.unshift(s.rec); wSel = 0;
  const ok = save('wts', wts); if (ok) { set.kg = Math.round(kg * 10) / 10; save('set', set); }
  $('wMsg').hidden = false; $('wMsg').textContent = ok ? `Uložené: ${nf(kg)} kg.` : 'Meranie sa nedá uložiť, pamäť je plná.';
  if (weigh === s) weigh = null;
  if (!$('t-w').hidden) drawW();
  wOld = s; if (s.live) s.timer = setTimeout(weighOff, 8000, s); // ešte dobehne správa o odpore
}
async function weighGo() {
  if (weigh) return;
  weighOff(wOld); wOld = null;
  $('wMsg').hidden = true;
  if (!navigator.bluetooth) return weighEnd('Tento prehliadač nevie Bluetooth. Otvorte aplikáciu v Chrome na Androide.');
  let dev;
  try { dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'ETA' }, { services: [0xffb0] }], optionalServices: [0xffb0] }); }
  catch (e) { log('Váha: ' + e.message); return weighEnd('Váha nebola vybraná. Krátko na ňu stúpte, aby sa zobudila, a skúste to znova.'); }
  const s = weigh = { live: true, dev, kg: 0, hint: 'Pripájam váhu…' }; drawW();
  dev.addEventListener('gattserverdisconnected', () => { if (weigh === s && !s.done) weighEnd('Váha sa odpojila skôr, než zmerala hmotnosť. Skúste to znova.'); }, { once: true });
  try {
    const c = await (await (await dev.gatt.connect()).getPrimaryService(0xffb0)).getCharacteristic(0xffb2);
    c.addEventListener('characteristicvaluechanged', e => weighData(s, e.target.value));
    await c.startNotifications(); weighHint(s, 'Postavte sa naboso na váhu a stojte, kým sa číslo neustáli.');
    if (!s.live) dev.gatt.disconnect();
  } catch (e) { log('Váha: ' + e.message); if (weigh === s) weighEnd('Váhu sa nepodarilo pripojiť. Zatvorte aplikáciu ETA, krátko na váhu stúpte a skúste to znova.'); }
}
$('wView').onclick = e => {
  const b = e.target.closest('button')?.dataset, g = e.target.closest('#wGraf');
  if (g) {
    const r = g.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 300;
    wSel = wPoints().pts.reduce((a, q) => Math.abs(q.x - x) < Math.abs(a.x - x) ? q : a).i; return drawW();
  }
  if (!b) return;
  if (b.wm) { wMet = b.wm; drawW(); }
  if (b.w === 'go') weighGo();
  if (b.w === 'stop') weighEnd();
  if (b.w === 'del' && confirm(`Zmazať meranie ${nf(wts[wSel].kg)} kg?`)) { wts.splice(wSel, 1); save('wts', wts); $('wMsg').hidden = true; drawW(); }
};
$('wView').onkeydown = e => {
  const k = { ArrowRight: -1, ArrowLeft: 1 }[e.key]; if (!k || !e.target.closest('#wGraf')) return;
  e.preventDefault(); wSel = clamp(wSel + k, 0, Math.min(30, wts.length) - 1); drawW(); $('wGraf').focus();
};
$('wView').addEventListener('toggle', e => { if (e.target.isConnected && e.target.matches('details')) wOpen = e.target.open; }, true);

/* ---------- vek z dátumu narodenia ---------- */
function ageOf(born) {
  const [y, m, d] = String(born || '').split('-').map(Number), n = new Date(); if (!y || !m || !d) return null;
  const a = n.getFullYear() - y - (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < d) ? 1 : 0);
  return a >= 10 && a <= 99 ? a : null;
}
/* Po narodeninách sa posunie vek a s ním aj tep, ale len ten, ktorý si človek sám neprepísal. */
function syncAge() {
  const a = ageOf(set.born); if (!a || a === set.age) return;
  for (const k of ['max', 'alert']) if (set[k] === 220 - set.age) set[k] = 220 - a;
  set.age = a; save('set', set);
}

/* ---------- nastavenia ---------- */
function drawWAge() {
  const q = wts[0], day = t => new Date(t).setHours(0, 0, 0, 0), n = q ? Math.round((day(Date.now()) - day(q.at)) / 864e5) : 0, old = n > 14;
  $('wAge').className = old ? 'old' : 'mut'; $('iKg').classList.toggle('old', old);
  if (!q) { $('wAge').textContent = 'V aplikácii zatiaľ nie je žiadne váženie.'; return; }
  const txt = `Posledné váženie: ${new Date(q.at).toLocaleDateString('sk')} (${n < 1 ? 'dnes' : n === 1 ? 'včera' : `pred ${n} dňami`}), ${nf(q.kg)} kg`;
  $('wAge').innerHTML = old ? `<div><b>Dávno ste sa nevážili</b><span>${txt}</span></div><button>Odvážiť sa</button>` : txt;
}
$('wAge').onclick = e => { if (e.target.matches('button')) tab('w'); };
function drawSet() {
  syncAge(); $('iBorn').value = set.born ?? ''; $('ageNow').textContent = set.age ? `Vek: ${set.age}${set.born ? '' : ' (zadaný ručne, po doplnení dátumu sa bude meniť sám)'}` : ''; $('iH').value = set.h ?? ''; $('etaF').innerHTML = Object.entries(ETA).map(([k, [l]]) => `<label>${l}<input data-e="${k}" inputmode="decimal" value="${set.eta?.[k] === undefined ? '' : String(set.eta[k]).replace('.', ',')}"></label>`).join(''); $('iMax').value = set.max ?? ''; $('iLim').value = nf(set.limit); $('iVoice').checked = set.voice;
  $('iKg').value = set.kg ?? ''; $('iAlert').value = set.alert ?? ''; $('iRamp').value = set.ramp; $('iCount').checked = set.count; $('iWide').checked = set.wide; $('iTint').checked = set.tint; $('iLook').value = set.look; drawWAge(); $('iMic').value = set.mic; $('autoInfo').textContent = autoInfo;
  $('words').innerHTML = Object.entries(CMDS).map(([k, c]) => `<label>${c[0]}<input data-k="${k}" maxlength="80" value="${esc(set.words[k] || c[1])}"></label>`).join('');
  $('ctlState').textContent = set.control ? 'Zapnuté. Aplikácia môže pás spustiť, zastaviť a meniť rýchlosť.' : 'Vypnuté. Aplikácia iba číta údaje a hovorí, akú rýchlosť si máte nastaviť.';
  $('bCtl').textContent = set.control ? 'Vypnúť ovládanie' : 'Zapnúť ovládanie';
  $('log').textContent = logs.slice().reverse().join('\n');
}
const num = (el, a, b) => { const v = toNum(el.value); return v >= a && v <= b ? v : null; };
$('iBorn').onchange = e => { const a = ageOf(e.target.value); if (a) { set.born = e.target.value; set.age = a; set.max = set.alert = 220 - a; save('set', set); } drawSet(); };
$('iH').onchange = e => { set.h = num(e.target, 100, 230); save('set', set); drawSet(); };
$('etaF').onchange = e => { const k = e.target.dataset.e, v = num(e.target, ETA[k][1], ETA[k][2]); set.eta = { ...set.eta, [k]: v ?? undefined }; save('set', set); e.target.value = v === null ? '' : String(v).replace('.', ','); };
$('iMax').onchange = e => { set.max = num(e.target, 100, 230); save('set', set); drawSet(); };
$('iLim').onchange = e => { set.limit = num(e.target, 1, 20) ?? set.limit; save('set', set); drawSet(); };
$('iKg').onchange = e => { set.kg = num(e.target, 30, 250); save('set', set); drawSet(); };
$('iAlert').onchange = e => { set.alert = num(e.target, 80, 230); save('set', set); drawSet(); };
$('iRamp').onchange = e => { set.ramp = e.target.value; save('set', set); };
$('iCount').onchange = e => { set.count = e.target.checked; save('set', set); };
$('iWide').onchange = e => { set.wide = e.target.checked; save('set', set); };
$('iLook').onchange = e => { set.look = e.target.value; save('set', set); applyLook(); };
$('iTint').onchange = e => { set.tint = e.target.checked; save('set', set); };
$('iMic').onchange = e => { set.mic = e.target.value; save('set', set); };
$('words').onchange = e => { const k = e.target.dataset.k; if (k) { set.words[k] = e.target.value.split(',').some(norm) ? e.target.value : ''; save('set', set); if (!set.words[k]) e.target.value = CMDS[k][1]; } };
$('bWords').onclick = () => { set.words = {}; save('set', set); drawSet(); };
$('bShare').onclick = async () => { try { await navigator.share({ title: 'Záznam Môj pás', text: logs.join('\n') }); } catch (e) { if (e.name !== 'AbortError') alert('Zdieľanie zlyhalo, použite Kopírovať záznam.'); } };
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
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ plans: mine, hist, fav: set.fav || [], weights: wts, body: { h: set.h || undefined, born: set.born || undefined, eta: set.eta } })], { type: 'application/json' }));
  a.download = 'moj-pas-zaloha.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('bImp').onclick = () => $('fImp').click();
$('fImp').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    const ps = (d.plans || []).map((p, i) => ({ id: /^m\w+$/.test(p.id) ? p.id : 'm' + Date.now() + i, kind: p.kind === 'walk' || p.kind === 'run' ? p.kind : undefined, name: String(p.name).slice(0, 60), steps: p.steps.map(s => ({ name: String(s.name).slice(0, 40), dur: +s.dur, speed: +s.speed, incl: +s.incl || 0 })) }));
    if (ps.some(p => !p.steps.length || p.steps.some(badStep))) throw Error('neplatný tréning');
    const hs = (d.hist || []).map(h => ({ at: +h.at, name: String(h.name), pid: /^\w+$/.test(h.pid || '') ? h.pid : undefined, demo: !!h.demo, t: +h.t, dist: +h.dist, kcal: +h.kcal || 0, hr: +h.hr || 0, hrMax: +h.hrMax || 0, steps: +h.steps || 0, est: !!h.est, s: h.s.map(x => x.map(Number)) }));
    mine = [...ps, ...mine.filter(m => !ps.some(p => p.id === m.id))];
    hist = [...hs, ...hist.filter(h => !hs.some(x => x.at === h.at))].sort((a, b) => b.at - a.at);
    if (Array.isArray(d.fav)) { set.fav = [...new Set([...(set.fav || []), ...d.fav.filter(x => /^\w+$/.test(x))])]; save('set', set); }
    const ws = (d.weights || []).map(w => ({ at: +w.at, kg: +w.kg, z: +w.z || undefined })).filter(w => w.at > 0 && w.kg >= 10 && w.kg <= 250);
    wts = [...ws, ...wts.filter(w => !ws.some(x => x.at === w.at))].sort((a, b) => b.at - a.at); wSel = 0;
    if (d.body) {
      const b = d.body, eta = Object.fromEntries(Object.keys(ETA).map(k => [k, +b.eta?.[k]]).filter(([k, v]) => v >= ETA[k][1] && v <= ETA[k][2]));
      if (+b.h >= 100 && +b.h <= 230) set.h = +b.h;
      if (Object.keys(eta).length) set.eta = eta;
      if (ageOf(b.born)) { const old = set.age; set.born = b.born; syncAge(); if (!old) set.max = set.alert = 220 - set.age; }
      save('set', set); drawSet();
    }
    alert(save('plans', mine) && save('hist', hist) && save('wts', wts) ? 'Záloha je načítaná.' : 'Zálohu sa nepodarilo uložiť.');
  } catch (err) { alert('Súbor sa nedá načítať: ' + err.message); }
  e.target.value = '';
};
$('bCopy').onclick = async () => { try { await navigator.clipboard.writeText(logs.join('\n')); $('bCopy').textContent = 'Skopírované'; setTimeout(() => { $('bCopy').textContent = 'Kopírovať záznam'; }, 2000); } catch { alert('Kopírovanie zlyhalo, spravte snímku obrazovky.'); } };

function tab(t) {
  micStop(); if (t !== 'w') { if (weigh) weighEnd(); $('wMsg').hidden = true; }
  for (const n of ['run', 'plan', 'hist', 'w', 'set']) $('t-' + n).hidden = n !== t;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  ({ run: draw, plan: drawPlans, hist: drawHist, w: drawW, set: drawSet })[t](); scrollTo(0, 0);
}
document.querySelector('nav').onclick = e => { const t = e.target.dataset.t; if (t) tab(t); };

const unsaved = load('rec', null); // tréning, ktorý prerušilo zatvorenie aplikácie
if (unsaved) { hist.unshift(unsaved); if (save('hist', hist)) localStorage.removeItem('rec'); msg('Prerušený tréning som uložil do histórie.'); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
syncAge(); micButton(); drawOffer(); draw(); autoConnect();
