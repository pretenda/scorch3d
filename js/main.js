// Page glue: panels, controls, name tags, minimap, and the frame loop.
import { Game, HALF } from './game.js';
import { WEAPONS, GEAR, RESALE, MOST, PLAIN, addStock, isShield, onSale, priceOf } from './weapons.js';
import { DRIVERS } from './ai.js';
import { PAINT } from './world.js';
import { topPower } from './ballistics.js';
import { N } from './terrain.js';
import { clamp, headingTo, DEG } from './util.js';
import { sound } from './audio.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => '$' + n.toLocaleString('en-US');
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('scorch3d.' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('scorch3d.' + k) : localStorage.setItem('scorch3d.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const pressed = b => (b ? 'aria-pressed="true"' : 'aria-pressed="false"');

let game;
try { game = new Game($('view')); } catch (e) {
  $('panel').innerHTML = '<section><h2>This browser could not start 3D graphics</h2><p>Scorch3D needs WebGL 2. Try a current Chrome, Firefox, Safari or Edge with hardware acceleration switched on.</p></section>';
  throw e;
}

// ---- match settings ----
const SETTINGS = {
  rounds: ['Rounds', [[1, '1'], [3, '3'], [5, '5'], [10, '10'], [20, '20']]],
  cash: ['Starting money', [[0, 'None'], [10000, '$10,000'], [30000, '$30,000'], [100000, '$100,000'], [1000000, '$1,000,000']]],
  interest: ['Interest on savings', [[0, 'None'], [0.05, '5%'], [0.1, '10%'], [0.2, '20%'], [0.3, '30%']]],
  wind: ['Wind', [[0, 'Calm'], [4, 'Breezy'], [8, 'Strong'], [13, 'Gale']]],
  gravity: ['Gravity', [[0.6, 'Low'], [1, 'Normal'], [1.5, 'Heavy']]],
  arms: ['Arms level', [[0, '0, basics only'], [1, '1'], [2, '2'], [3, '3'], [4, '4, everything']]],
  useless: ['Useless items', [[false, 'Hidden'], [true, 'On sale']]],
  guide: ['Aiming dots', [['off', 'None'], ['short', 'Short'], ['full', 'Full arc']]],
};
const NAMES = ['Player 1', 'Brannock', 'Odile', 'Vasko', 'Hettie', 'Quill', 'Marrow', 'Tamsin'];
const fresh = (i, driver) => ({ name: NAMES[i], driver, colour: PAINT[i] });
const options = {
  players: [fresh(0, 'human'), fresh(1, 'rookie'), fresh(2, 'gunner'), fresh(3, 'marksman')],
  rounds: 5, cash: 10000, interest: 0.05, wind: 8, gravity: 1, arms: 4, useless: false, guide: 'short', ...store.get('options'),
};
let settingsOpen = false;               // phones fold the match settings away
const swatch = k => `<u style="background:${esc(k.colour)}"></u>`;

const ui = game.ui = {
  title() {
    game.reset();
    game.world.clearTanks(); game.tanks = [];
    $('hud').hidden = true; $('tags').innerHTML = '';
    const save = store.get('match2'), P = options.players;
    $('panel').innerHTML = `<section class="start"><h1>Scorch3D</h1>
      <p class="lead">One island, several tanks, and a great deal of loose earth.</p>
      <div class="card"><div class="crew">${P.map((p, i) => `<div>${swatch(p)}<input id="name${i}" maxlength="14" value="${esc(p.name)}" aria-label="Name of tank ${i + 1}">
        <select id="driver${i}" aria-label="Who drives tank ${i + 1}">${Object.entries(DRIVERS).map(([v, d]) => `<option value="${v}" ${v === p.driver ? 'selected' : ''}>${d.label}</option>`).join('')}</select>
        <button data-drop="${i}" ${P.length < 3 ? 'disabled' : ''} aria-label="Remove tank ${i + 1}">×</button></div>`).join('')}</div>
      <button class="alt" id="add" ${P.length > 7 ? 'disabled' : ''}>Add a tank</button>
      <button class="alt more" id="more" aria-expanded="${settingsOpen}" aria-controls="settings">Match settings</button>
      <div class="set ${settingsOpen ? '' : 'shut'}" id="settings">${Object.entries(SETTINGS).map(([k, [label, o]]) => `<label>${label}<select id="set-${k}">${o.map(([v, t]) => `<option value="${v}" ${v === options[k] ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`).join('')}</div>
      <div class="foot"><button class="go" id="start">Start match</button>
      ${save ? `<button class="alt" id="continue">Continue saved match, round ${save.round + 1} of ${save.options.rounds}</button>` : ''}</div>
      <p class="keys">Set more tanks to Person to take turns on this device. <span class="keyed">A and D turn the gun, W and S tilt it, Q and E set power, Space fires, Shift makes fine steps. Drag to look around and scroll to zoom.</span><span class="touched">Drag to look around and pinch to zoom.</span></p></div></section>`;
    const keep = () => store.set('options', options);
    P.forEach((p, i) => {
      $('name' + i).oninput = e => { p.name = e.target.value.trim() || `Tank ${i + 1}`; keep(); };
      $('driver' + i).onchange = e => { p.driver = e.target.value; keep(); };
    });
    $('panel').querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { P.splice(b.dataset.drop, 1); keep(); ui.title(); });
    $('add').onclick = () => {
      const c = PAINT.findIndex(c => !P.some(p => p.colour === c));
      P.push({ ...fresh(c, 'gunner'), name: NAMES.slice(1).find(n => !P.some(p => p.name === n)) || `Tank ${P.length + 1}` });
      keep(); ui.title();
    };
    $('more').onclick = e => { settingsOpen = !settingsOpen; e.currentTarget.setAttribute('aria-expanded', settingsOpen); $('settings').classList.toggle('shut', !settingsOpen); if (settingsOpen) $('more').scrollIntoView(); };
    for (const k of Object.keys(SETTINGS)) $('set-' + k).onchange = e => { options[k] = SETTINGS[k][1][e.target.selectedIndex][0]; keep(); };
    $('start').onclick = () => { sound.start(); store.set('match2', null); $('panel').innerHTML = ''; game.newMatch(structuredClone(options)); };
    if (save) $('continue').onclick = () => { sound.start(); $('panel').innerHTML = ''; game.resume(save); };
  },

  table(last) {
    const rows = ranking();
    return `<table><tr><th>Tank</th><th><span class="long">Rounds won</span><span class="short">Won</span></th><th><span class="long">Knockouts</span><span class="short">KOs</span></th><th>Damage</th><th>${last ? 'Earned' : 'Money'}</th></tr>${rows.map(k =>
      `<tr><td>${swatch(k)}${esc(k.name)}</td><td>${k.wins}</td><td>${k.kills}</td><td>${Math.round(k.dealt)}</td><td>${money(last ? k.earned : k.cash)}</td></tr>`).join('')}</table>`;
  },

  standings() {
    $('hud').hidden = true; $('tags').innerHTML = '';
    return new Promise(done => {
      const saver = [...game.tanks].sort((a, b) => b.interest - a.interest)[0];
      $('panel').innerHTML = `<section><h2>After round ${game.round + 1} of ${game.options.rounds}</h2>${ui.table()}
        ${saver.interest ? `<p>Savings earned ${Math.round(game.options.interest * 100)}% interest. ${esc(saver.name)} did best with ${money(saver.interest)}.</p>` : ''}
        <div class="foot"><button class="go" id="next">To the armoury</button></div></section>`;
      $('next').onclick = () => { $('panel').innerHTML = ''; done(); };
      $('next').focus();
    });
  },

  shop(g, me) {
    $('hud').hidden = true; $('tags').innerHTML = '';
    store.set('match2', game.saved());
    return new Promise(done => {
      const left = game.options.rounds - game.round;
      const deal = (id, w) => {          // what one press buys or sells
        const have = me.stock[id] || 0, unit = w.units || 1, lot = Math.min(have, w.pack * unit), price = priceOf(w, left);
        return { have, price, lot, back: Math.round(price * RESALE * lot / (w.pack * unit)),
          canBuy: have < (w.perRound ? 1 : MOST * unit) && me.cash >= price, canSell: lot > 0 && have !== Infinity };
      };
      const card = ([id, w]) => {
        const d = deal(id, w), have = d.have === Infinity ? 'unlimited' : Math.floor(d.have) + (w.units ? ' units' : '');
        return `<article><b>${w.name}${w.pack > 1 ? ` ×${w.pack}` : ''}</b><b>${money(d.price)}</b><p>${w.about}</p>
          <footer><span>You have ${have}</span><button data-sell="${id}" ${d.canSell ? '' : 'disabled'} title="Sell for ${money(d.back)}">Sell</button><button class="buy" data-buy="${id}" ${d.canBuy ? '' : 'disabled'}>Buy</button></footer></article>`;
      };
      const draw = focus => {
        const at = $('panel').scrollTop;
        $('panel').innerHTML = `<section><div class="purse"><div><h2>Armoury: ${esc(me.name)}</h2>Round ${game.round + 1} of ${game.options.rounds}. ${game.options.interest ? `Unspent money earns ${Math.round(game.options.interest * 100)}%.` : 'Unspent money carries over.'}</div><b>${money(me.cash)}</b></div>
          <h3>Weapons</h3><div class="shop">${Object.entries(WEAPONS).filter(([, w]) => onSale(w, game.options)).map(card).join('')}</div>
          <h3>Gear</h3><div class="shop">${Object.entries(GEAR).filter(([, w]) => onSale(w, game.options)).map(card).join('')}</div>
          <div class="foot stick"><button class="go" id="next">Done</button></div><button class="alt" id="quit">Save and quit to title</button></section>`;
        $('panel').scrollTop = at;
        $('panel').querySelectorAll('[data-buy],[data-sell]').forEach(b => b.onclick = () => {
          const buying = !!b.dataset.buy, id = b.dataset.buy || b.dataset.sell, w = WEAPONS[id] || GEAR[id], d = deal(id, w);
          if (buying) { me.cash -= d.price; addStock(me.stock, id); } else { me.cash += d.back; me.stock[id] -= d.lot; }
          sound.clank(); store.set('match2', game.saved());
          draw(b.dataset.buy ? `[data-buy="${id}"]` : `[data-sell="${id}"]`);
        });
        $('next').onclick = () => { sound.start(); $('panel').innerHTML = ''; done(); };
        $('quit').onclick = () => ui.title();
        if (focus) $('panel').querySelector(focus)?.focus({ preventScroll: true });
      };
      draw();
      $('panel').scrollTop = 0;
    });
  },

  /** Auto Defense: pick a shield before the round's first shot. */
  defend(g, me) {
    return new Promise(done => {
      const ids = Object.keys(GEAR).filter(id => isShield(GEAR[id]) && me.stock[id] > 0);
      $('panel').innerHTML = `<section class="small"><h2>Auto Defense: ${esc(me.name)}</h2><p>Raise a shield before the first shot?</p>
        ${ids.map(id => `<button class="go" style="margin-bottom:8px" data-up="${id}">${GEAR[id].name} (${me.stock[id]})</button>`).join('')}<button class="alt" data-up="">Not this round</button></section>`;
      $('panel').querySelectorAll('[data-up]').forEach(b => b.onclick = () => { $('panel').innerHTML = ''; done(b.dataset.up); });
    });
  },

  results() {
    $('hud').hidden = true; $('tags').innerHTML = '';
    store.set('match2', null);
    const [best] = ranking(), top = (f, label, show) => { const k = [...game.tanks].sort((a, b) => f(b) - f(a))[0]; return f(k) > 0 ? `<li>${label}: <b>${esc(k.name)}</b>, ${show(f(k))}</li>` : ''; };
    $('panel').innerHTML = `<section><h2>${esc(best.name)} wins the match</h2>${ui.table(true)}
      <ul>${top(k => k.dealt, 'Heaviest hitter', n => `${Math.round(n)} damage`)}${top(k => k.kills, 'Most knockouts', n => n)}${top(k => k.cash, 'Fullest wallet', money)}</ul>
      <div class="foot"><button class="go" id="again">Play again with the same tanks</button></div><button class="alt" id="home">Back to title</button></section>`;
    $('again').onclick = () => { $('panel').innerHTML = ''; game.newMatch(structuredClone(options)); };
    $('home').onclick = () => ui.title();
  },

  round() {
    $('hud').hidden = false; $('deck').classList.add('idle');
    $('tags').innerHTML = game.tanks.map((k, i) => `<button class="tag" data-k="${i}" title="Point at ${esc(k.name)}"><span>${esc(k.name)}</span><i><b style="background:${esc(k.colour)}"></b></i></button>`).join('');
    $('tags').querySelectorAll('.tag').forEach(t => t.onclick = () => {
      const me = game.active, k = game.tanks[t.dataset.k];
      if (aiming() && k !== me) { game.look.yaw = 0; setAim('heading', headingTo(me, k)); }
      t.blur();
    });
    miniBase = null;
  },

  turn(g, k) { const h = k.driver === 'human'; driving = false; $('deck').classList.toggle('idle', !h); $('fire').disabled = !h; if (h) { arms(); sync(); } },
  busy() { $('deck').classList.add('idle'); $('fire').disabled = true; driving = false; document.activeElement?.blur(); },
  say(t) { $('say').textContent = t; },
  damage(k, n) {
    const el = document.createElement('span');
    el.className = 'hit'; el.textContent = '−' + Math.round(n);
    $('tags').append(el);
    floats.push({ el, x: k.x, y: k.y + 7, z: k.z, life: 0 });
  },

  pause() {
    if ($('hud').hidden || paused || $('panel').innerHTML) return;
    paused = true;
    $('panel').innerHTML = `<section class="small"><h2>Paused</h2><p>Quitting keeps your match as it was in the last armoury.</p>
      <button class="go" id="back">Resume</button><button class="alt" id="mute">${sound.muted ? 'Turn sound on' : 'Turn sound off'}</button><button class="alt" id="leave">Quit to title</button></section>`;
    $('back').onclick = ui.unpause;
    $('mute').onclick = e => { sound.muted = !sound.muted; e.target.textContent = sound.muted ? 'Turn sound on' : 'Turn sound off'; };
    $('leave').onclick = () => { paused = false; ui.title(); };
    $('back').focus();
  },
  unpause() { paused = false; $('panel').innerHTML = ''; },
};
const ranking = () => [...game.tanks].sort((a, b) => b.wins - a.wins || b.kills - a.kills || b.dealt - a.dealt);

let paused = false, driving = false;
const floats = [];
const aiming = () => !paused && game.mode === 'aim' && !!game.fireNow;

const charge = k => Math.min(k.cells, k.stock.battery || 0);
function arms() {
  const me = game.active, rows = [$('weapons'), $('gear')], at = rows.map(r => r.scrollLeft);
  $('weapons').innerHTML = Object.entries(WEAPONS).filter(([id]) => me.stock[id] > 0).map(([id, w]) =>
    `<button data-w="${id}" title="${w.about}" ${pressed(id === me.weapon)}>${w.name}${id !== PLAIN ? `<small>${me.stock[id]}</small>` : ''}</button>`).join('');
  $('gear').innerHTML = (WEAPONS[me.weapon].energy ? `<button data-g="cells" title="Batteries to spend on this shot. Press to add one.">Charge<small>${charge(me)} of ${Math.min(9, me.stock.battery || 0)}</small></button>` : '')
    + Object.entries(GEAR).filter(([id]) => me.stock[id] > 0 && id !== 'auto' || me.shieldType === id && me.shield > 0).map(([id, w]) => {
      const up = me.shieldType === id && me.shield > 0, left = Math.floor(me.stock[id] || 0);
      const no = (isShield(w) && (!left || (up && me.shield >= w.absorb))) || (id === 'battery' && me.hp >= 100) || (id === 'fuel' && me.buried);
      const on = id === 'fuel' ? driving : up || me.guide === id || (id === 'trigger' && me.trigger) || (id === 'parachute' && !me.packed);
      const name = id === 'fuel' ? (driving ? 'Back to aiming' : 'Drive') : up ? `${w.name} ${Math.ceil(me.shield / w.absorb * 100)}%` : w.name;
      return `<button data-g="${id}" title="${w.about}" ${pressed(on)} ${no ? 'disabled' : ''}>${name}<small>${left}</small></button>`;
    }).join('');
  rows.forEach((r, i) => { r.scrollLeft = at[i]; });   // on phones these rows scroll sideways
  $('aim').hidden = driving; $('drive').hidden = !driving;
  $('weapons').querySelectorAll('button').forEach(b => b.onclick = () => { if (aiming()) { me.weapon = b.dataset.w; sound.tick(); arms(); } });
  $('gear').querySelectorAll('button').forEach(b => b.onclick = () => {
    if (!aiming()) return;
    if (b.dataset.g === 'cells') me.cells = charge(me) >= Math.min(9, me.stock.battery || 0) ? 0 : charge(me) + 1;
    else if (b.dataset.g === 'fuel') driving = !driving; else game.useGear(me, b.dataset.g);
    sync(); arms();
  });
}

const LIMITS = { heading: null, elevation: [-10, 90], power: [50, 1000] };
function setAim(key, v) {
  const k = game.active, lim = LIMITS[key];
  k[key] = lim ? clamp(v, lim[0], key === 'power' ? topPower(k) : lim[1]) : (v + 360) % 360;
  sync();
}
function sync() {
  const k = game.active;
  if (!k) return;
  $('power').max = topPower(k);
  for (const key of Object.keys(LIMITS)) {
    $(key).value = k[key];
    $(key + 'v').textContent = key === 'power' ? Math.round(k.power) : (Math.round(k[key] * 2) / 2 % 360) + '°';
  }
  $('fuelv').textContent = Math.ceil(k.stock.fuel || 0);
}
for (const key of Object.keys(LIMITS)) $(key).oninput = e => aiming() ? setAim(key, +e.target.value) : sync();

// ---- fire, buttons ----
function fire() { if (aiming()) { sound.start(); game.bird = false; labelBird(); game.fireNow(); } }
const labelBird = () => { $('overview').textContent = game.bird ? 'Tank view' : 'Map view'; };
const toggleBird = () => { game.bird = !game.bird; labelBird(); };
$('fire').onclick = fire;
$('overview').onclick = e => { toggleBird(); e.currentTarget.blur(); };
$('menu').onclick = () => ui.pause();

const RATE = { heading: 45, elevation: 32, power: 300 }, NUDGE = { heading: 0.5, elevation: 0.5, power: 1 };
let held = null;                       // an on-screen arrow being held down
document.querySelectorAll('[data-nudge]').forEach(b => {
  const [key, dir] = b.dataset.nudge.split(',');
  const step = () => { if (aiming()) { setAim(key, game.active[key] + dir * NUDGE[key]); sound.tick(); } };
  b.onpointerdown = () => { step(); held = { key, dir: +dir, t: 0 }; };
  b.onclick = e => { e.preventDefault(); if (!e.detail) step(); };   // keyboard presses only
});
document.querySelectorAll('[data-drive]').forEach(b => { b.onpointerdown = () => { held = { drive: b.dataset.drive.split(',').map(Number) }; }; });
addEventListener('pointerup', () => { held = null; });
addEventListener('pointercancel', () => { held = null; });

// ---- keyboard ----
const KEYS = { KeyA: ['heading', -1], ArrowLeft: ['heading', -1], KeyD: ['heading', 1], ArrowRight: ['heading', 1], KeyW: ['elevation', 1], ArrowUp: ['elevation', 1], KeyS: ['elevation', -1], ArrowDown: ['elevation', -1], KeyE: ['power', 1], KeyQ: ['power', -1] };
const down = new Map();
let fine = false;
addEventListener('keydown', e => {
  fine = e.shiftKey;
  if ($('hud').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Escape' && !e.repeat) return paused ? ui.unpause() : ui.pause();
  if (paused) return;
  const slider = e.target.matches?.('input[type=range]') && e.code.startsWith('Arrow');
  if (KEYS[e.code] && !slider) { if (!down.has(e.code)) down.set(e.code, 0); e.preventDefault(); }
  if (e.code === 'Space' && !e.repeat && (!e.target.matches?.('button') || e.target.closest('#weapons'))) { e.preventDefault(); fire(); }
  if (e.code === 'KeyV' && !e.repeat) toggleBird();
});
addEventListener('keyup', e => { fine = e.shiftKey; down.delete(e.code); });
addEventListener('blur', () => { down.clear(); held = null; });

function holdControls(dt) {
  if (!aiming()) return;
  if (driving) {
    let turn = 0, go = 0;
    for (const code of down.keys()) { const [key, d] = KEYS[code]; if (key === 'heading') turn += d; if (key === 'elevation') go += d; }
    if (held?.drive) { turn += held.drive[0]; go += held.drive[1]; }
    if (turn || go) { game.drive(game.active, clamp(turn, -1, 1), clamp(go, -1, 1), dt); sync(); }
    if (!(game.active.stock.fuel > 0)) { driving = false; arms(); }
    return;
  }
  const push = (key, dir, t) => setAim(key, game.active[key] + dir * RATE[key] * dt * (fine ? 0.1 : clamp(0.12 + t * 1.2, 0, 1)));
  for (const [code, t] of down) { push(...KEYS[code], t); down.set(code, t + dt); }
  if (held?.key && (held.t += dt) > 0.3) push(held.key, held.dir, held.t - 0.3);
}

// ---- looking around ----
const touches = new Map();
let pinch = 0;
const view = $('view');
view.onpointerdown = e => { touches.set(e.pointerId, e); view.setPointerCapture(e.pointerId); };
view.onpointermove = e => {
  const was = touches.get(e.pointerId);
  if (!was) return;
  touches.set(e.pointerId, e);
  if (touches.size === 2) {
    const [a, b] = [...touches.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (pinch) game.look.dist = clamp(game.look.dist * pinch / d, 9, 150);
    pinch = d;
    return;
  }
  game.look.yaw += (e.clientX - was.clientX) * 0.3;
  game.look.pitch = clamp(game.look.pitch + (e.clientY - was.clientY) * 0.005, 0.05, 1.45);
};
view.onpointerup = view.onpointercancel = e => { touches.delete(e.pointerId); pinch = 0; };
view.addEventListener('wheel', e => { e.preventDefault(); game.look.dist = clamp(game.look.dist * (1 + clamp(e.deltaY, -100, 100) * 0.0015), 9, 150); }, { passive: false });

// ---- minimap ----
let miniBase = null, miniAge = 0;
const mini = $('mini').getContext('2d');
const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
function drawMini(dt) {
  if ((miniAge += dt) < 0.1 || $('hud').hidden || $('deck').classList.contains('idle')) return;
  miniAge = 0;
  const S = 160, me = game.active, at = v => (v + HALF) / (HALF * 2) * S;
  if (miniBase !== game.terrain || game.terrain.version !== miniBase.seen) {
    miniBase = game.terrain; miniBase.seen = miniBase.version;
    const img = new ImageData(S, S), t = game.terrain, th = game.world.theme, land = rgb(th.a), rock = rgb(th.rock), sea = rgb(th.sea[0]), shoal = rgb(th.sea[1]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = Math.floor(y / S * (N - 1)) * N + Math.floor(x / S * (N - 1)), h = t.h[k], o = (y * S + x) * 4;
      const [a, b, f] = h < 0 ? [shoal, sea, clamp(-h / 6, 0, 1)] : [land, rock, clamp(h / 55, 0, 1)];
      const light = h < 0 ? 1 : 1.1 + clamp((h - t.h[k + N + 1]) * -0.16, -0.45, 0.45) - t.scorch[k] * 0.5;
      for (let c = 0; c < 3; c++) img.data[o + c] = (a[c] + (b[c] - a[c]) * f) * light;
      img.data[o + 3] = 255;
    }
    miniImage = img;
  }
  mini.putImageData(miniImage, 0, 0);
  if (me?.alive) {
    const a = me.heading * DEG;
    mini.strokeStyle = '#fff'; mini.lineWidth = 1.5; mini.setLineDash([4, 3]);
    mini.beginPath(); mini.moveTo(at(me.x), at(me.z)); mini.lineTo(at(me.x) + Math.sin(a) * 230, at(me.z) - Math.cos(a) * 230); mini.stroke();
    mini.setLineDash([]);
    if (me.last) {
      const x = at(me.last[0]), z = at(me.last[2]);
      mini.lineWidth = 2; mini.beginPath(); mini.moveTo(x - 4, z - 4); mini.lineTo(x + 4, z + 4); mini.moveTo(x + 4, z - 4); mini.lineTo(x - 4, z + 4); mini.stroke();
    }
  }
  for (const k of game.tanks) if (k.alive) {
    mini.fillStyle = k.colour; mini.strokeStyle = '#fff'; mini.lineWidth = 1.5;
    mini.beginPath(); mini.arc(at(k.x), at(k.z), 4.5, 0, 7); mini.fill(); mini.stroke();
  }
}
let miniImage = null;
$('mini').onclick = e => {
  if (!aiming()) return;
  const r = e.target.getBoundingClientRect(), f = HALF * 2;
  setAim('heading', headingTo(game.active, { x: (e.clientX - r.left) / r.width * f - HALF, z: (e.clientY - r.top) / r.height * f - HALF }));
};

// ---- name tags, scores, wind ----
let scoreKey = '';
function drawHud(dt) {
  if ($('hud').hidden) return;
  $('tags').querySelectorAll('.tag').forEach(t => {
    const k = game.tanks[t.dataset.k], p = k?.alive && game.world.project(k.x, k.y + (k.floating ? 13 : 6), k.z);
    t.style.visibility = p ? 'visible' : 'hidden';
    if (!p) return;
    t.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-100%)`;
    t.querySelector('b').style.width = k.hp + '%';
  });
  for (const f of [...floats]) {
    f.life += dt;
    const p = game.world.project(f.x, f.y + f.life * 5, f.z);
    if (f.life > 1.6 || !f.el.isConnected) { f.el.remove(); floats.splice(floats.indexOf(f), 1); continue; }
    f.el.style.visibility = p ? 'visible' : 'hidden';
    if (p) f.el.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-100%)`;
  }
  const key = game.tanks.map(k => [Math.ceil(k.hp), k.alive, k.active].join()).join('|');
  if (key !== scoreKey) {
    scoreKey = key;
    $('scores').innerHTML = game.tanks.map(k => `<div class="${k.alive ? '' : 'out'} ${k.active ? 'now' : ''}"><u style="background:${k.colour}"></u>${esc(k.name)}<em>${Math.ceil(k.hp)}</em></div>`).join('');
  }
  const w = game.env.wind;
  $('windv').textContent = Math.round(Math.hypot(w.x, w.z) * 3);
  $('arrow').setAttribute('transform', `rotate(${(Math.atan2(w.x, -w.z) / DEG - game.world.view.yaw).toFixed(1)})`);
}

// ---- phones ----
// On a small screen the controls cover much of the view, so the camera and messages make room for them.
const small = matchMedia('(max-width:600px),(max-height:500px)');
let deckHeight = 0;
new ResizeObserver(() => {
  deckHeight = $('deck').offsetHeight;
  if (deckHeight) $('hud').style.setProperty('--deck', deckHeight + 'px');
}).observe($('deck'));

// ---- frame loop ----
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // Once every person is out, the rest of the round plays at triple speed.
  const people = game.tanks.filter(k => k.driver === 'human');
  const hurry = people.length && !people.some(k => k.alive) && !$('hud').hidden ? 3 : 1;
  holdControls(dt);
  if (!paused) for (let i = 0; i < hurry; i++) game.update(dt);
  game.world.covered = small.matches && !$('deck').classList.contains('idle') ? deckHeight : 0;
  drawHud(dt);
  drawMini(dt);
  if (!window.scorch.paused) game.world.render();
  requestAnimationFrame(frame);
}
window.scorch = { game, frame, paused: false };   // handy in the console
addEventListener('resize', () => game.world.resize());
ui.title();
requestAnimationFrame(frame);
