// Page glue: panels, controls, name tags, minimap, and the frame loop.
import { Game, HALF } from './game.js';
import { WEAPONS, GEAR, UNGUIDED, PLAIN, deal, trade, isShield, onSale } from './weapons.js';
import { DRIVERS } from './ai.js';
import { PAINT } from './world.js';
import { topPower } from './ballistics.js';
import { N } from './terrain.js';
import { clamp, headingTo, turnBetween, DEG } from './util.js';
import { sound } from './audio.js';
import { Host, Guest } from './online.js';
import { cleanCode, CODE_LENGTH } from './net.js';
import { cleanName } from './wire.js';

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
  guide: ['Aiming dots', [['off', 'None'], ['short', 'Short'], ['full', 'Full arc']]],
};
const NAMES = ['Player 1', 'Brannock', 'Odile', 'Vasko', 'Hettie', 'Quill', 'Marrow', 'Tamsin'];
const fresh = (i, driver) => ({ name: NAMES[i], driver, colour: PAINT[i] });
const options = {
  players: [fresh(0, 'human'), fresh(1, 'rookie'), fresh(2, 'gunner'), fresh(3, 'marksman')],
  rounds: 5, cash: 10000, interest: 0.05, wind: 8, gravity: 1, arms: 4, guide: 'short', ...store.get('options'),
};
while (options.players.length < 2) options.players.push(fresh(options.players.length, 'gunner'));   // a host may have saved only themselves
let settingsOpen = false;               // phones fold the match settings away
const swatch = k => `<u style="background:${esc(k.colour)}"></u>`;

const visit = {                         // this tab only, so a reload can find its way back into a game
  get(k) { try { return sessionStorage.getItem('scorch3d.' + k); } catch { return null; } },
  set(k, v) { try { v == null ? sessionStorage.removeItem('scorch3d.' + k) : sessionStorage.setItem('scorch3d.' + k, v); } catch { /* private mode */ } },
};
/** Fill the panel. In an online game this can land on top of an open menu, which it replaces. */
function panel(html) { paused = false; $('panel').innerHTML = html; }
const online = () => game.host || game.guest;
const invite = code => `${location.origin}${location.pathname}?join=${code}`;
const addressBar = code => { try { history.replaceState(null, '', code ? '?join=' + code : location.pathname); } catch { /* sandboxed */ } };
const crewRow = (k, tail = '') => `<div>${swatch(k)}<b>${esc(k.name)}</b><span>${tail || (k.driver === 'human' ? 'Person' : DRIVERS[k.driver]?.label || '')}</span>`;

const ui = game.ui = {
  /** The first screen. While hosting it doubles as the lobby. */
  title() {
    const host = game.host, guests = host?.seats || [];
    game.reset();
    game.world.clearTanks(); game.tanks = [];
    $('hud').hidden = true; $('tags').innerHTML = ''; paused = false;
    const save = !host && store.get('match2'), P = options.players;
    $('panel').innerHTML = `<section class="start"><h1>Scorch3D</h1>
      <p class="lead">One island, several tanks, and a great deal of loose earth.</p>
      <div class="card">${host ? `<div class="code"><span>Game code</span><b id="code">${host.code}</b><button id="invite">Send invite</button></div>
        <p id="invited">Friends open this page, choose Join online and type the code.</p>` : ''}<div class="crew">${P.map((p, i) => `<div>${swatch(p)}<input id="name${i}" maxlength="14" value="${esc(p.name)}" aria-label="Name of tank ${i + 1}">
        <select id="driver${i}" aria-label="Who drives tank ${i + 1}">${Object.entries(DRIVERS).map(([v, d]) => `<option value="${v}" ${v === p.driver ? 'selected' : ''}>${d.label}</option>`).join('')}</select>
        <button data-drop="${i}" ${P.length + guests.length < 3 || P.length < 2 ? 'disabled' : ''} aria-label="Remove tank ${i + 1}">×</button></div>`).join('')}${guests.map((g, i) => `${crewRow(g, 'Online')}<button data-kick="${i}" aria-label="Remove ${esc(g.name)}">×</button></div>`).join('')}</div>
      <button class="alt" id="add" ${P.length + guests.length > 7 ? 'disabled' : ''}>Add a tank</button>
      <button class="alt more" id="more" aria-expanded="${settingsOpen}" aria-controls="settings">Match settings</button>
      <div class="set ${settingsOpen ? '' : 'shut'}" id="settings">${Object.entries(SETTINGS).map(([k, [label, o]]) => `<label>${label}<select id="set-${k}">${o.map(([v, t]) => `<option value="${v}" ${v === options[k] ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`).join('')}</div>
      <div class="foot"><button class="go" id="start" ${P.length + guests.length < 2 ? 'disabled' : ''}>Start match</button>
      ${host ? '<button class="alt" id="shut">Stop hosting</button>' : '<div class="pair"><button class="alt" id="host">Host online</button><button class="alt" id="join">Join online</button></div>'}
      ${save ? `<button class="alt" id="continue">Continue saved ${save.online ? 'online ' : ''}match, round ${save.round + 1} of ${save.options.rounds}</button>` : ''}</div>
      <p class="keys">Set more tanks to Person to take turns on this device. <span class="keyed">A and D turn the gun, W and S tilt it, Q and E set power, Space fires, Shift makes fine steps. Drag to look around and scroll to zoom.</span><span class="touched">Drag to look around and pinch to zoom.</span></p></div></section>`;
    const keep = () => store.set('options', options);
    P.forEach((p, i) => {
      $('name' + i).oninput = e => { p.name = e.target.value.trim() || `Tank ${i + 1}`; keep(); };
      if (host) $('name' + i).onchange = () => host.lobby();
      $('driver' + i).onchange = e => { p.driver = e.target.value; keep(); if (host) host.lobby(); };
    });
    $('panel').querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { P.splice(b.dataset.drop, 1); keep(); redraw(); });
    $('panel').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => host.kick(guests[b.dataset.kick]));
    const redraw = () => (host ? host.lobby() : ui.title());
    $('add').onclick = () => {
      const c = PAINT.findIndex(c => ![...P, ...guests].some(p => p.colour === c));
      P.push({ ...fresh(c, 'gunner'), name: NAMES.slice(1).find(n => !P.some(p => p.name === n)) || `Tank ${P.length + 1}` });
      keep(); redraw();
    };
    $('more').onclick = e => { settingsOpen = !settingsOpen; e.currentTarget.setAttribute('aria-expanded', settingsOpen); $('settings').classList.toggle('shut', !settingsOpen); if (settingsOpen) $('more').scrollIntoView(); };
    for (const k of Object.keys(SETTINGS)) $('set-' + k).onchange = e => { options[k] = SETTINGS[k][1][e.target.selectedIndex][0]; keep(); };
    $('start').onclick = () => { sound.start(); store.set('match2', null); begin(); };
    if (save) $('continue').onclick = () => { sound.start(); if (save.online) openGame(save); else { panel(''); game.resume(save); } };
    if (host) {
      $('shut').onclick = () => { host.close(); while (P.length < 2) P.push(fresh(PAINT.findIndex(c => !P.some(p => p.colour === c)), 'gunner')); ui.title(); };
      $('invite').onclick = async () => {
        const url = invite(host.code);
        try {
          if (navigator.share) return await navigator.share({ title: 'Scorch3D', text: `Join my Scorch3D game with code ${host.code}`, url });
          await navigator.clipboard.writeText(url);
          if ($('invite')) $('invite').textContent = 'Link copied';
        } catch (e) { if (e.name !== 'AbortError' && $('invited')) $('invited').textContent = url; }
      };
    } else {
      $('host').onclick = () => { sound.start(); openGame(); };
      $('join').onclick = () => { sound.start(); ui.joining(); };
    }
  },

  // ---- online ----
  joining(code = '', problem = '') {
    game.reset();
    $('hud').hidden = true; $('tags').innerHTML = '';
    panel(`<section class="small"><h2>Join an online game</h2><form id="joinform">
      <label class="field">Your name<input id="myname" maxlength="14" autocomplete="off" value="${esc(store.get('name') || '')}" required></label>
      <label class="field">Game code<input id="mycode" class="codein" maxlength="${CODE_LENGTH + 3}" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(code)}" required></label>
      <p id="problem" role="alert">${esc(problem)}</p><button class="go" id="joingo">Join</button></form><button class="alt" id="home">Back</button></section>`);
    $('home').onclick = () => { guestTry?.leave(); addressBar(); ui.title(); };
    $('mycode').oninput = e => { e.target.value = cleanCode(e.target.value); };
    $('joinform').onsubmit = e => {
      e.preventDefault();
      sound.start();
      const name = cleanName($('myname').value), c = cleanCode($('mycode').value);
      if (!name) { $('problem').textContent = 'Type a name first.'; return; }
      if (c.length !== CODE_LENGTH) { $('problem').textContent = `The code has ${CODE_LENGTH} letters.`; return; }
      store.set('name', name);
      joinGame(c, name);
    };
    (store.get('name') ? $(code ? 'joingo' : 'mycode') : $('myname')).focus();
  },
  crew() {                               // somebody joined or left: redraw the lobby around whatever is being typed
    const el = document.activeElement, id = el?.id, at = el?.selectionStart, top = $('panel').scrollTop;
    ui.title();
    $('panel').scrollTop = top;
    if (id && $(id)) { $(id).focus({ preventScroll: true }); if (at != null) try { $(id).setSelectionRange(at, at); } catch { /* not a text box */ } }
  },
  locals: () => (game.tanks.length ? game.tanks.filter(k => !k.remote) : options.players),
  freeColour: guests => { const used = [...options.players, ...guests].map(p => p.colour); return used.length < 8 && PAINT.find(c => !used.includes(c)); },
  lobby(tanks) {
    $('hud').hidden = true; $('tags').innerHTML = '';
    panel(`<section class="small"><h2>Game ${esc(game.guest.code)}</h2><p>You're in. Waiting for ${esc(game.guest.hostName)} to start the match.</p>
      <div class="crew">${tanks.map(k => crewRow(k) + '</div>').join('')}</div><button class="alt" id="leave">Leave</button></section>`);
    $('leave').onclick = leave;
  },
  /** Done here, but others are not. */
  hold(names) {
    $('hud').hidden = true; $('tags').innerHTML = '';
    panel(`<section class="small"><h2>Ready</h2><p id="pending" role="status"></p>
      ${game.host ? '<button class="alt" id="go">Start without waiting</button>' : ''}<button class="alt" id="leave">${game.host ? 'Save and quit to title' : 'Leave the game'}</button></section>`);
    if (game.host) $('go').onclick = () => game.host.skip();
    $('leave').onclick = leave;
    ui.pending(names);
  },
  pending(names) { if ($('pending')) $('pending').textContent = names.length ? `Still in the armoury: ${names.join(', ')}.` : 'Waiting for the round to start.'; },
  link(text) { $('net').textContent = text; $('net').hidden = !text; },
  over(text) { visit.set('room', null); addressBar(); ui.joining('', text); },
  cheer() { sound.win(); },
  save() { const h = game.host; if (!game.guest) store.set('match2', { ...game.saved(), ...(h && { online: h.saved() }) }); },

  table(last) {
    const rows = ranking();
    return `<table><tr><th>Tank</th><th><span class="long">Rounds won</span><span class="short">Won</span></th><th><span class="long">Knockouts</span><span class="short">KOs</span></th><th>Damage</th><th>${last ? 'Earned' : 'Money'}</th></tr>${rows.map(k =>
      `<tr><td>${swatch(k)}${esc(k.name)}</td><td>${k.wins}</td><td>${k.kills}</td><td>${Math.round(k.dealt)}</td><td>${money(last ? k.earned : k.cash)}</td></tr>`).join('')}</table>`;
  },

  standings() {
    const guest = game.guest;
    $('hud').hidden = true; $('tags').innerHTML = '';
    return new Promise(done => {
      const saver = [...game.tanks].sort((a, b) => b.interest - a.interest)[0];
      panel(`<section><h2>After round ${game.round + 1} of ${game.options.rounds}</h2>${ui.table()}
        ${saver.interest ? `<p>Savings earned ${Math.round(game.options.interest * 100)}% interest. ${esc(saver.name)} did best with ${money(saver.interest)}.</p>` : ''}
        ${guest ? `<p>Waiting for ${esc(guest.hostName)} to continue.</p><button class="alt" id="leave">Leave the game</button>` : '<div class="foot"><button class="go" id="next">To the armoury</button></div>'}</section>`);
      if (guest) { $('leave').onclick = leave; return; }
      $('next').onclick = () => { $('panel').innerHTML = ''; done(); };
      $('next').focus();
    });
  },

  shop(g, me) {
    $('hud').hidden = true; $('tags').innerHTML = '';
    ui.save();
    return new Promise(done => {
      const left = game.options.rounds - game.round;
      const card = ([id, w]) => {
        const d = deal(me, id, game.options, left), have = d.have === Infinity ? 'unlimited' : Math.floor(d.have) + (w.units ? ' units' : '');
        return `<article><b>${w.name}${w.pack > 1 ? ` ×${w.pack}` : ''}</b><b>${money(d.price)}</b><p>${w.about}</p>
          <footer><span>You have ${have}</span><button data-sell="${id}" ${d.canSell ? '' : 'disabled'} title="Sell for ${money(d.back)}">Sell</button><button class="buy" data-buy="${id}" ${d.canBuy ? '' : 'disabled'}>Buy</button></footer></article>`;
      };
      const draw = focus => {
        const at = $('panel').scrollTop;
        panel(`<section><div class="purse"><div><h2>Armoury: ${esc(me.name)}</h2>Round ${game.round + 1} of ${game.options.rounds}. ${game.options.interest ? `Unspent money earns ${Math.round(game.options.interest * 100)}%.` : 'Unspent money carries over.'}</div><b>${money(me.cash)}</b></div>
          <h3>Weapons</h3><div class="shop">${Object.entries(WEAPONS).filter(([, w]) => onSale(w, game.options)).map(card).join('')}</div>
          <h3>Gear</h3><div class="shop">${Object.entries(GEAR).filter(([, w]) => onSale(w, game.options)).map(card).join('')}</div>
          <div class="foot stick"><button class="go" id="next">Done</button></div><button class="alt" id="quit">${game.guest ? 'Leave the game' : 'Save and quit to title'}</button></section>`);
        $('panel').scrollTop = at;
        $('panel').querySelectorAll('[data-buy],[data-sell]').forEach(b => b.onclick = () => {
          const buying = !!b.dataset.buy, id = b.dataset.buy || b.dataset.sell;
          trade(me, id, buying, game.options, left);
          game.guest?.send({ t: buying ? 'buy' : 'sell', id });
          sound.clank(); ui.save();
          draw(b.dataset.buy ? `[data-buy="${id}"]` : `[data-sell="${id}"]`);
        });
        $('next').onclick = () => { sound.start(); $('panel').innerHTML = ''; done(); };
        $('quit').onclick = leave;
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
      panel(`<section class="small"><h2>Auto Defense: ${esc(me.name)}</h2><p>Raise a shield before the first shot?</p>
        ${ids.map(id => `<button class="go" style="margin-bottom:8px" data-up="${id}">${GEAR[id].name} (${me.stock[id]})</button>`).join('')}<button class="alt" data-up="">Not this round</button></section>`);
      $('panel').querySelectorAll('[data-up]').forEach(b => b.onclick = () => { $('panel').innerHTML = ''; done(b.dataset.up); });
    });
  },

  results() {
    $('hud').hidden = true; $('tags').innerHTML = '';
    const guest = game.guest;
    if (!guest) store.set('match2', null);
    const [best] = ranking(), top = (f, label, show) => { const k = [...game.tanks].sort((a, b) => f(b) - f(a))[0]; return f(k) > 0 ? `<li>${label}: <b>${esc(k.name)}</b>, ${show(f(k))}</li>` : ''; };
    panel(`<section><h2>${esc(best.name)} wins the match</h2>${ui.table(true)}
      <ul>${top(k => k.dealt, 'Heaviest hitter', n => `${Math.round(n)} damage`)}${top(k => k.kills, 'Most knockouts', n => n)}${top(k => k.cash, 'Fullest wallet', money)}</ul>
      ${guest ? `<p>${esc(guest.hostName)} can start another match. Stay here to play again.</p>` : '<div class="foot"><button class="go" id="again">Play again with the same tanks</button></div>'}<button class="alt" id="home">${guest ? 'Leave the game' : 'Back to title'}</button></section>`);
    if (!guest) $('again').onclick = begin;
    $('home').onclick = leave;
  },

  round() {
    panel('');
    $('hud').hidden = false; $('deck').classList.add('idle');
    $('tags').innerHTML = game.tanks.map((k, i) => `<button class="tag" data-k="${i}" title="Point at ${esc(k.name)}"><span>${esc(k.name)}</span><i><b style="background:${esc(k.colour)}"></b></i></button>`).join('');
    $('tags').querySelectorAll('.tag').forEach(t => t.onclick = () => {
      const me = game.active, k = game.tanks[t.dataset.k];
      if (picking() && k !== me) setMark({ x: k.x, z: k.z });
      else if (aiming() && k !== me) { game.look.yaw = 0; setAim('heading', headingTo(me, k)); }
      t.blur();
    });
    miniBase = null;
  },

  turn(g, k) { const h = game.mine(k); if (game.guest && !paused) panel(''); driving = false; $('deck').classList.toggle('idle', !h); $('fire').disabled = !h; if (h) { arms(); sync(); } },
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
    const late = game.host?.waitingFor() || [];
    $('panel').innerHTML = `<section class="small"><h2>${online() ? `Game ${esc(online().code)}` : 'Paused'}</h2><p>${game.guest ? 'The game carries on while this is open.' : game.host ? 'The game carries on while this is open. Quitting ends it for everyone and keeps the match as it was in the last armoury.' : 'Quitting keeps your match as it was in the last armoury.'}</p>
      ${late.length ? `<button class="alt" id="skip">Let the computer take ${esc(late[0])}'s turn</button>` : ''}
      <button class="go" id="back">Resume</button><button class="alt" id="mute">${sound.muted ? 'Turn sound on' : 'Turn sound off'}</button><button class="alt" id="leave">${game.guest ? 'Leave the game' : 'Quit to title'}</button></section>`;
    paused = true;
    if (late.length) $('skip').onclick = () => { ui.unpause(); game.host?.skip(); };
    $('back').onclick = ui.unpause;
    $('mute').onclick = e => { sound.muted = !sound.muted; e.target.textContent = sound.muted ? 'Turn sound on' : 'Turn sound off'; };
    $('leave').onclick = leave;
    $('back').focus();
  },
  unpause() { paused = false; $('panel').innerHTML = ''; },
};

// ---- starting, joining and leaving online games ----
let guestTry = null;                     // the game this device is joining or playing in as a guest
function begin() {
  panel('');
  const o = structuredClone(options);
  if (game.host) o.players = game.host.players(o.players);
  game.newMatch(o);
}
async function openGame(save) {
  let gone = false;
  panel(`<section class="small"><h2>${save ? 'Reopening your game' : 'Setting up your game'}</h2><p role="status">${save ? 'Getting the same code back. After a reload this can take a minute or two.' : 'Getting a code for your friends.'}</p><button class="alt" id="home">Cancel</button></section>`);
  $('home').onclick = () => { gone = true; ui.title(); };
  try {
    const host = await Host.open(game, ui, save?.online);
    if (gone) return host.close();
    stayAwake();
    if (save) { panel(''); game.resume(save); } else ui.title();
  } catch (e) {
    if (gone) return;
    panel(`<section class="small"><h2>Could not open an online game</h2><p>${esc(e.message)}</p><button class="go" id="home">Back</button></section>`);
    $('home').onclick = () => ui.title();
  }
}
async function joinGame(code, name) {
  const token = visit.get('token') || crypto.randomUUID();
  visit.set('token', token);
  guestTry?.leave();
  const guest = guestTry = new Guest(game, ui, code, name, token);
  $('joingo').disabled = true; $('joingo').textContent = 'Joining…'; $('problem').textContent = '';
  try {
    await guest.join();
    if (guest.closed) return;
    visit.set('room', code); addressBar(code);
    stayAwake();
  } catch (e) { if (!guest.closed) { guest.closed = true; ui.joining(code, e.message); } }
}
function leave() {
  if (guestTry) { guestTry.leave(); guestTry = null; visit.set('room', null); addressBar(); }
  game.host?.close();
  ui.title();
}
/** A phone that locks its screen drops out of the game, so ask it not to. */
let wake = null;
async function stayAwake() { try { if (online() && (!wake || wake.released)) wake = await navigator.wakeLock.request('screen'); } catch { /* not supported, or battery saver */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) stayAwake(); else if (online()) hiddenAt = performance.now(); });
// Hidden pages get no animation frames, and a hidden host would stop the game for everyone.
let hiddenAt = 0;
setInterval(() => {
  if (!document.hidden || !online()) return;
  const now = performance.now();
  for (let left = Math.min(3, (now - hiddenAt) / 1000); left > 0; left -= 0.05) game.update(0.05);
  hiddenAt = now;
}, 250);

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
    else if (b.dataset.g === 'fuel') driving = !driving; else {
      const was = me.guide;
      game.useGear(me, b.dataset.g);
      if (picking()) askMark(); else if (was === 'lazyboy' && me.guide !== was) endMark();
    }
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
function fire() {
  if (picking() && !game.active.mark && !unguided()) return askMark();
  if (aiming()) { sound.start(); if (game.active.mark) game.look.yaw = 0; game.bird = false; labelBird(); game.fireNow(); }
}
const labelBird = () => { $('overview').textContent = game.bird ? 'Tank view' : 'Map view'; };

// Lazy Boy goes wherever you click: on the island, on the small map, or on a rival's name.
const picking = () => aiming() && game.active.guide === 'lazyboy';
const touch = matchMedia('(pointer:coarse)');
const unguided = () => UNGUIDED.has(WEAPONS[game.active.weapon].kind);
function askMark() {
  if (unguided()) return ui.say(`Lazy Boy does not work with ${WEAPONS[game.active.weapon].name}`);
  driving = false; game.bird = true; labelBird();
  ui.say(`${touch.matches ? 'Tap' : 'Click'} where you want the shot to go`);
}
function endMark() { game.bird = false; labelBird(); ui.say(`${game.active.name}, your turn`); }
function setMark(at) {
  const me = game.active;
  if (!at || game.terrain.heightAt(at.x, at.z) < 0.3) return ui.say('That is out at sea. Pick a spot on the island');
  if (unguided()) return askMark();
  const was = me.heading;
  me.mark = { x: at.x, z: at.z };
  setAim('heading', headingTo(me, at));
  if (game.bird) game.look.yaw += turnBetween(me.heading, was);      // the map turns with the gun; hold it still
  sound.tick();
  ui.say(`Locked on. Fire when ready, or ${touch.matches ? 'tap' : 'click'} somewhere else`);
}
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
let tap = null;                        // where a press began, until it turns into a drag
view.onpointerdown = e => { tap = touches.size ? null : { x: e.clientX, y: e.clientY }; touches.set(e.pointerId, e); view.setPointerCapture(e.pointerId); };
view.onpointermove = e => {
  const was = touches.get(e.pointerId);
  if (!was) return;
  if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8) return;
  tap = null;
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
view.onpointerup = view.onpointercancel = e => {
  touches.delete(e.pointerId); pinch = 0;
  if (tap && e.type === 'pointerup' && picking()) setMark(game.world.pick(e.clientX, e.clientY));
  tap = null;
};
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
    if (me.mark) {
      mini.strokeStyle = '#ff5a2e'; mini.lineWidth = 3; mini.beginPath(); mini.arc(at(me.mark.x), at(me.mark.z), 6, 0, 7); mini.stroke(); mini.strokeStyle = '#fff';
    }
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
  const at = { x: (e.clientX - r.left) / r.width * f - HALF, z: (e.clientY - r.top) / r.height * f - HALF };
  if (picking()) setMark(at); else setAim('heading', headingTo(game.active, at));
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
    $('scores').innerHTML = game.tanks.map(k => `<div class="${k.alive ? '' : 'out'} ${k.active ? 'now' : ''}"><u style="background:${esc(k.colour)}"></u>${esc(k.name)}<em>${Math.ceil(k.hp)}</em></div>`).join('');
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
  if (!paused || online()) for (let i = 0; i < hurry; i++) game.update(dt);
  game.world.covered = small.matches && !$('deck').classList.contains('idle') ? deckHeight : 0;
  online()?.frame();
  drawHud(dt);
  drawMini(dt);
  if (!window.scorch.paused) game.world.render();
  requestAnimationFrame(frame);
}
window.scorch = { game, frame, paused: false };   // handy in the console
addEventListener('resize', () => game.world.resize());
const invited = cleanCode(new URLSearchParams(location.search).get('join'));
if (invited) {
  ui.joining(invited);
  if (visit.get('room') === invited && store.get('name')) joinGame(invited, store.get('name'));   // back after a reload
} else ui.title();
requestAnimationFrame(frame);
