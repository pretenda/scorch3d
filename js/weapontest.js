// The weapon test range at /weapontest: every weapon in turn, on open ground that mends itself.
import { Game } from './game.js';
import { WEAPONS } from './weapons.js';
import { PAINT } from './world.js';
import { Terrain, N, CELL, HALF } from './terrain.js';
import { forecast } from './ballistics.js';
import { clamp, DEG, lerp } from './util.js';
import { sound } from './audio.js';

const $ = id => document.getElementById(id);
const IDS = Object.keys(WEAPONS);
const GUN = { x: 0, z: 58 }, MARK = { x: 0, z: -30 };      // the gun faces north, down a gentle slope
const MEND = 0.8;                                          // seconds for the ground to heal
// These need a tank to work on. Everything else lands on empty ground.
const TARGETS = { hog: { x: 7, z: MARK.z - 6 }, laser: MARK, plasma: { x: 0, z: GUN.z - 20 } };

const game = new Game($('view')), world = game.world;
game.options = { guide: 'off' };
game.env = { wind: { x: 0, z: 0 }, gravity: 1 };
game.ui = { damage(k, n) { hurt += n; $('hits').textContent = `${Math.round(hurt)} damage`; } };

world.setTheme('highland');
const ground = game.terrain = new Terrain(7, 'hills');
// Press the hills down into a plain that falls away from the gun, and leave the coast alone.
ground.h.forEach((h, k) => {
  const z = Math.floor(k / N) * CELL - HALF, level = 20 + z * 0.08;
  if (h > level) ground.h[k] = level + (h - level) * 0.05;
});
ground.orig.set(ground.h);
const whole = ground.h.slice();

let at = 0, hurt = 0, count = null, mend = null;

const label = text => { $('next').innerHTML = `${text}<small class="keyed">Space</small>`; };

function describe() {
  const w = WEAPONS[IDS[at]], next = WEAPONS[IDS[(at + 1) % IDS.length]];
  $('name').textContent = `${at + 1}/${IDS.length} ${w.name}`;
  $('about').textContent = w.about + (w.energy ? ' Fired here with 9 batteries.' : w.kind === 'riot' ? ' Your tank starts buried here.' : '');
  $('hits').textContent = '';
  label(`Next: ${next.name}`);
  $('pick').value = IDS[at];
}

function tank(spot, colour, extra) {
  const k = { name: '', driver: 'human', colour, x: spot.x, z: spot.z, y: ground.heightAt(spot.x, spot.z), hp: 1000, alive: true, shield: 0, shieldType: null, vy: 0, heat: 0,
    heading: 0, hull: 0, elevation: 45, power: 500, cells: 0, stock: {}, cash: 0, earned: 0, dealt: 0, ...extra };
  game.tanks.push(k);
  world.addTank(k);
  return k;
}

/** Put everything back as it was, with the gun laid for weapon number `i`. */
function setUp(i) {
  at = (i + IDS.length) % IDS.length;
  const id = IDS[at], w = WEAPONS[id], broken = ground.h.slice();
  game.reset();
  world.clearTanks(); game.tanks = [];
  world.smoke.list = []; world.fire.list = []; world.chips = [];
  world.flash.intensity = world.glare = world.shake = 0;
  world.setTrail(null);
  ground.h.set(whole);
  ground.scorch.fill(0);
  world.setTerrain(ground);
  for (const b of [...world.treeSpots, ...world.rockSpots]) if (Math.abs(b.x) < 48) b.gone = true;

  const gun = tank(GUN, PAINT[0], { weapon: id, stock: { [id]: Infinity, battery: 9 }, cells: 9 });
  if (TARGETS[w.kind]) tank(TARGETS[w.kind], PAINT[1]);
  if (w.kind === 'laser') {
    const t = game.tanks[1];
    gun.elevation = Math.atan2(t.y - gun.y - 0.7, gun.z - t.z) / DEG;
  } else {
    const far = MARK.z + ({ roll: 25, leap: 40 }[w.kind] || 0);      // room to roll, or to leap on
    let lo = 50, hi = 1000;
    for (let n = 0; n < 16; n++) {
      gun.power = (lo + hi) / 2;
      if (forecast(gun, 0, gun.elevation, gun.power, game.env, ground, []).z > far) lo = gun.power; else hi = gun.power;
    }
  }
  if (w.kind === 'riot') { ground.ball(gun.x, gun.y, gun.z, 10); while (ground.slump()); }
  if (w.kind === 'fire') {               // a hollow beside the landing spot, for the fuel to run into
    ground.carve(MARK.x + 5, ground.heightAt(MARK.x, MARK.z) + 11, MARK.z - 12, 16);
    ground.scorch.fill(0);
    while (ground.slump());
  }
  const mended = ground.h.slice();
  ground.h.set(broken);
  ground.dirty = true; ground.moving = false;
  mend = { broken, mended, t: 0, stand: game.tanks.map(k => [k, k.y]) };

  hurt = 0;
  game.active = gun;
  game.look = { yaw: 0, pitch: 0.36, dist: 27 };
  game.mode = 'aim';
  describe();
}

function start(i) { setUp(i); count = 3; sound.tick(); }
function next() { if (count === null) start(started ? at + 1 : at); started = true; }
let started = false;

function tick(dt) {
  if (mend) {
    mend.t = Math.min(1, mend.t + dt / MEND);
    const s = mend.t * mend.t * (3 - 2 * mend.t);
    for (let k = 0; k < ground.h.length; k++) ground.h[k] = lerp(mend.broken[k], mend.mended[k], s);
    ground.dirty = true;
    for (const [k, y] of mend.stand) { k.y = y; k.vy = 0; }      // the ground heals around the tanks, not under them
    if (mend.t === 1) mend = null;
  }
  if (count !== null) {
    const was = Math.ceil(count);
    count -= dt;
    if (count <= 0) {
      count = null;
      game.fire(game.active, WEAPONS[IDS[at]]);
      game.quiet();                    // lets a smoke tracer hang its path up once it is down
    } else if (Math.ceil(count) < was) sound.tick();
  }
  const text = count === null ? '' : String(Math.ceil(count));
  if ($('count').textContent !== text) $('count').textContent = text;
  world.covered = $('test').offsetHeight * 1.6;      // slides the picture up, clear of the panel
  game.update(dt);
}

// ---- controls ----
$('pick').innerHTML = IDS.map(id => `<option value="${id}">${WEAPONS[id].name}</option>`).join('');
const press = (id, event, fn) => $(id).addEventListener(event, e => { sound.start(); e.currentTarget.blur(); fn(e); });
press('next', 'click', next);
press('again', 'click', () => { started = true; start(at); });
press('prev', 'click', () => { started = true; start(at - 1); });
press('pick', 'change', e => { started = true; start(IDS.indexOf(e.target.value)); });
addEventListener('keydown', e => {
  if (e.code !== 'Space') return;
  e.preventDefault();
  if (!e.repeat) { sound.start(); next(); }
});
const view = $('view');
view.onpointerdown = e => view.setPointerCapture(e.pointerId);
view.onpointermove = e => {
  if (!view.hasPointerCapture(e.pointerId)) return;
  game.look.yaw += e.movementX * 0.3;
  game.look.pitch = clamp(game.look.pitch + e.movementY * 0.005, 0.05, 1.45);
};
addEventListener('resize', () => world.resize());

setUp(0);
label(`Fire: ${WEAPONS[IDS[0]].name}`);
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tick(dt);
  world.render();
  requestAnimationFrame(frame);
}
window.scorch = { game, tick };        // handy in the console
requestAnimationFrame(frame);
