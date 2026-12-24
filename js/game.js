// Match rules: turns, shells in flight, damage, money. Drawing goes through World, controls through UI.
import { Terrain, SHAPE_NAMES, HALF } from './terrain.js';
import { World, THEMES } from './world.js';
import { WEAPONS, GEAR, PLAIN, PX, BORES, UNGUIDED, isShield, startingStock, deathWeapon } from './weapons.js';
import { Fuel } from './fuel.js';
import { launch, stepShell, contact, forecast, topPower, STEP, BODY, DOME, GRAVITY } from './ballistics.js';
import { planTurn, shopFor, solve } from './ai.js';
import { cleanOptions, cleanTank, packTank, applyGround, diffGround, wholeGround, snapGround } from './wire.js';
import { clamp, headingTo, lerp, makeRng, turnBetween, direction, DEG } from './util.js';
import { sound } from './audio.js';

export const PAY = { damage: 40, kill: 4000, win: 5000, round: 1000 };
const LINES = ['Mind your paintwork.', 'This one has your name on it.', 'Hold still a moment.', 'I measured twice.', 'Wind, do your worst.',
  'Try not to take it personally.', 'That hill was in my way.', 'I hope you packed a parachute.', 'Somebody hold my tea.', 'Close your hatch.'];
const TICK = 1 / 60;                     // the rules run on a fixed clock, so every screen in an online game sees the same shot
const newSeed = () => Math.floor(Math.random() * 2 ** 31);
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class Game {
  constructor(canvas) {
    this.world = new World(canvas);
    this.tanks = [];
    this.env = { wind: { x: 2, z: 1 }, gravity: 1 };
    this.look = { yaw: 0, pitch: 0.36, dist: 27 };
    this.luck = Math.random;           // chance that affects play; seeded for each shot
    this.host = null;                  // set while hosting an online game (see online.js)
    this.guest = null;                 // set while playing in somebody else's
    this.match = 0;                    // bumped to abandon a running match
    this.reset();
    this.buildMap(newSeed());
  }

  /** Is this tank driven by somebody at this device? */
  mine(k) { return k?.driver === 'human' && (this.guest ? this.tanks[this.guest.seat] === k : !k.remote); }

  /** Show a line of text here and on every guest's screen. */
  tell(text) { this.ui.say(text); this.host?.emit({ t: 'say', text }); }

  /** Drop everything in flight. A match that was waiting on any of it simply never resumes. */
  reset() {
    this.match++;
    for (const b of this.bodies || []) this.world.removeShell(b.mesh);
    this.bodies = []; this.fuel = this.jet = null; this.waiting = []; this.timers = [];
    this.lag = this.owed = 0;
    this.glide = this.tween = this.fireNow = this.active = this.lead = this.trail = null;
    this.mode = 'title';
  }

  buildMap(seed, theme) {
    const rng = makeRng(seed), names = Object.keys(THEMES);
    this.themeAt = theme ?? (this.themeAt ?? Math.floor(rng() * names.length)) + 1;
    this.world.setTheme(names[this.themeAt % names.length]);
    this.terrain = new Terrain(seed, SHAPE_NAMES[Math.floor(rng() * SHAPE_NAMES.length)]);
    this.world.setTerrain(this.terrain);
    this.rng = rng;
  }

  // ---- match flow ----
  newMatch(options) {
    this.reset();
    this.options = options;
    this.round = 0;
    this.tanks = options.players.map(p => ({ ...p, cash: options.cash, wins: 0, kills: 0, dealt: 0, earned: 0, stock: startingStock() }));
    this.play();
  }

  resume(saved) {
    this.reset();
    this.options = saved.options; this.round = saved.round;
    this.tanks = saved.tanks.map(k => ({ ...k, stock: { ...k.stock, [PLAIN]: Infinity } }));
    this.play(true);
  }

  saved() {
    return { options: this.options, round: this.round, tanks: this.tanks.map(({ name, driver, colour, cash, wins, kills, dealt, earned, stock, stocked, remote }) =>
      ({ name, driver, colour, cash, wins, kills, dealt, earned, stock, stocked, remote })) };
  }

  async play(resumed = false) {
    const id = this.match, live = () => id === this.match;
    for (; this.round < this.options.rounds; this.round++) {
      if (!resumed) for (const k of this.tanks) { k.stocked = k.driver !== 'human'; if (k.stocked) shopFor(k, this.options); }
      resumed = false;
      this.mode = 'title';
      this.host?.stage(() => ({ t: 'shop', ...this.scene() }));
      // People at this device shop one after another; people online all shop at the same time.
      const away = this.tanks.filter(k => k.remote && !k.stocked).map(k => this.host.shopped(k));
      for (const k of this.tanks) if (!k.stocked && !k.remote) {
        await this.ui.shop(this, k);
        if (!live()) return;
        k.stocked = true;
        this.host?.stocked();
      }
      if (away.length) { this.ui.hold(this.host.unready()); await Promise.all(away); if (!live()) return; }
      await this.playRound(live);
      if (!live()) return;
      if (this.round + 1 < this.options.rounds) { this.host?.stage(() => ({ t: 'standings', ...this.scene() })); await this.ui.standings(this); if (!live()) return; }
    }
    this.mode = 'title';
    this.host?.stage(() => ({ t: 'results', ...this.scene() }));
    this.ui.results(this);
  }

  /** What a guest's screen needs to draw the standings, the armoury or a turn. */
  scene() { return { options: this.options, round: this.round, tanks: this.tanks.map(packTank) }; }

  /** The whole battlefield, for guests at the start of a round and for anyone coming back partway through. */
  field() {
    return { t: 'round', ...this.scene(), seed: this.terrain.seed, theme: this.themeAt, wind: this.env.wind, ground: wholeGround(this.terrain) };
  }

  async playRound(live) {
    this.buildMap(newSeed());
    this.world.clearTanks();
    this.world.setTrail(null);
    this.env.gravity = this.options.gravity;
    const spots = this.terrain.spawnPoints(this.tanks.length, this.rng).sort(() => Math.random() - 0.5);
    this.tanks.forEach((k, i) => {
      Object.assign(k, { x: spots[i].x, z: spots[i].z, hp: 100, alive: true, shield: 0, shieldType: null, guide: null, mark: null, trigger: false, packed: false, cells: 0, buried: false, vy: 0, heat: 0,
        floating: false, active: false, elevation: 45, power: 500, weapon: PLAIN, grudge: null, tries: 0, last: null, hurtBy: null });
      k.y = this.terrain.heightAt(k.x, k.z);
      k.heading = k.hull = Math.round(headingTo(k, { x: 0, z: 0 }));
      this.world.addTank(k);
      this.world.clearScenery(k.x, k.z, 7);
    });
    const a = Math.random() * 6.283, w = this.options.wind * Math.random() * 0.8;
    this.env.wind = { x: Math.cos(a) * w, z: Math.sin(a) * w };
    const order = [...this.tanks].sort(() => Math.random() - 0.5);
    this.mode = 'overview';
    if (this.host) { snapGround(this.terrain); this.host.emit(this.field()); }
    this.ui.round(this);
    this.tell(`Round ${this.round + 1} of ${this.options.rounds}`);
    await this.wait(2.6);
    for (const k of this.tanks) if (live() && k.driver === 'human' && k.stock.auto > 0 && Object.keys(GEAR).some(id => isShield(GEAR[id]) && k.stock[id] > 0)) {
      if (k.remote) this.tell(`${k.name} is choosing a shield`);
      const id = await (k.remote ? this.host.defend(k) : this.ui.defend(this, k));
      if (!live()) return;
      if (id) this.useGear(k, id);
    }

    for (let turn = 0; live() && this.living().length > 1; turn = (turn + 1) % order.length) {
      const k = order[turn];
      if (!k.alive) continue;
      await this.takeTurn(k, live);
      const max = this.options.wind, p = v => clamp(v + (Math.random() - 0.5) * max * 0.3, -max, max);
      this.env.wind = { x: p(this.env.wind.x), z: p(this.env.wind.z) };
    }
    if (!live()) return;
    const winner = this.living()[0];
    if (winner) { winner.wins++; this.pay(winner, PAY.win); sound.win(); this.focus = winner; }
    this.host?.emit({ t: 'won', k: this.tanks.indexOf(winner) });
    this.tell(winner ? `${winner.name} wins the round` : 'Nobody left standing');
    this.mode = 'watch';
    await this.wait(3.4);
    if (!live()) return;
    for (const k of this.tanks) {
      this.pay(k, PAY.round);
      k.interest = Math.round(k.cash * this.options.interest);   // whatever you did not spend grows
      k.cash += k.interest;
    }
    this.tell('');
  }

  async takeTurn(k, live) {
    this.active = k; k.active = true;
    k.power = Math.min(k.power, topPower(k));
    this.mode = 'aim';
    this.look.yaw = 0;
    this.ui.turn(this, k);
    this.host?.stage(() => ({ t: 'turn', k: this.tanks.indexOf(k), wind: this.env.wind, ...this.scene() }));
    let person = k.driver === 'human';
    if (person) {
      this.tell(k.buried ? `${k.name}, you are buried. Clear the earth or dig out the hard way` : `${k.name}, your turn`);
      sound.clank();
      if (k.remote) person = await this.host.decide(k);      // false: they are gone, so the computer steps in
      else await new Promise(go => { this.fireNow = go; });
      this.fireNow = null;
      if (!live()) return;
    }
    if (!person) {
      this.glide = null;
      this.tell(k.driver !== 'human' && Math.random() < 0.3 ? `${k.name}: “${LINES[Math.floor(Math.random() * LINES.length)]}”` : k.driver === 'human' ? `The computer is playing for ${k.name}` : `${k.name} is taking aim`);
      await this.wait(0.8);
      const plan = planTurn(k, this.tanks, this.env, this.terrain);
      for (const g of plan.gear) this.useGear(k, g);
      const h = k.heading, e = k.elevation, turn = turnBetween(h, plan.heading);
      await new Promise(done => {
        let t = 0;
        this.tween = dt => {
          t = Math.min(1, t + dt / 1.2);
          const s = t * t * (3 - 2 * t);
          k.heading = (h + turn * s + 360) % 360;
          k.elevation = lerp(e, plan.elevation, s);
          if (t === 1) { this.tween = null; done(); }
        };
      });
      Object.assign(k, { heading: plan.heading, elevation: plan.elevation, power: plan.power, weapon: plan.weapon, cells: plan.cells });
      await this.wait(0.3);
    }
    if (!live()) return;
    const seed = newSeed();
    this.tell(person ? '' : `${k.name} fires: ${WEAPONS[k.weapon].name}`);
    this.host?.emit({ t: 'shoot', k: this.tanks.indexOf(k), tank: packTank(k), seed });
    await this.shoot(k, seed);
    this.sync();
    // A tank that is finished goes up, and can take others with it.
    for (let out; live() && (out = this.tanks.find(o => o.alive && o.hp <= 0));) {
      const by = out.hurtBy, seed = newSeed();
      if (by && by !== out) { by.kills++; this.pay(by, PAY.kill); }
      this.tell(by === out ? `${out.name} did that to themselves` : `${out.name} is out`);
      this.host?.emit({ t: 'out', k: this.tanks.indexOf(out), by: this.tanks.indexOf(by || out), seed });
      await this.demolish(out, by || out, seed, live);
      if (!live()) return;
      this.sync();
    }
    k.active = false;
    if (!(k.stock[k.weapon] > 0)) k.weapon = PLAIN;
  }

  /** Fire, and wait until everything has come to rest. */
  async shoot(k, seed) {
    this.luck = makeRng(seed);
    this.lag = this.owed = 0;
    this.ui.busy(this, k);
    this.fire(k, WEAPONS[k.weapon]);
    await this.quiet();
  }

  /** A finished tank sets off one of the weapons, with its full effect, right where it stands. */
  async demolish(out, by, seed, live) {
    out.alive = false;
    this.focus = { x: out.x, y: out.y, z: out.z };
    this.mode = 'watch';
    await this.wait(0.7);
    if (!live()) return;
    this.luck = makeRng(seed);
    this.world.wreck(out);
    const w = WEAPONS[deathWeapon(this.luck())], y = out.y + 1.2;
    this.world.explosion(out.x, y, out.z, 5); sound.boom(5);      // the tank itself; only for show
    if (w.kind === 'laser') this.laser({ x: out.x, y: y + 150, z: out.z }, { x: 0, y: -1, z: 0 }, w, by, 156);      // straight down out of the sky
    else this.burst({ x: out.x, y, z: out.z, vx: 0, vy: 0, vz: 0, age: 1, owner: by, weapon: w }, 'ground');
    this.focus.r = this.focus.r || w.r;
    await this.quiet();
  }

  // ---- online: guests play each shot themselves, then take the host's word for how it ended ----
  sync() {
    if (!this.host) return;
    for (const k of this.living()) k.heat = 0;
    this.host.emit({ t: 'state', tanks: this.tanks.map(packTank), ground: diffGround(this.terrain) });
  }

  /** Guest: take over the host's tanks, options and round number. */
  adopt(m) {
    this.options = cleanOptions(m.options);
    this.round = Math.floor(+m.round) || 0;
    this.takeTanks(m.tanks);
  }

  takeTanks(raw) {
    const tanks = raw.slice(0, 8).map(cleanTank);
    if (tanks.length !== this.tanks.length) this.tanks = tanks.map(() => ({}));
    this.tanks.forEach((k, i) => Object.assign(k, tanks[i], { vy: 0, heat: 0, floating: false }));
  }

  /** Guest: a new round, or the current one after coming back. */
  enterRound(m) {
    this.reset();
    this.adopt(m);
    this.buildMap(Math.floor(+m.seed) || 1, Math.abs(Math.floor(+m.theme)) || 0);
    applyGround(this.terrain, m.ground);
    this.world.clearTanks();
    this.world.setTrail(null);
    this.env = { wind: { x: +m.wind.x || 0, z: +m.wind.z || 0 }, gravity: this.options.gravity };
    for (const k of this.tanks) {
      k.active = false;
      this.world.addTank(k);
      this.world.clearScenery(k.x, k.z, 7);
      if (!k.alive) this.world.wreck(k);
    }
    this.mode = 'overview';
    this.ui.round(this);
  }

  /** Guest: how the host says things stand after a shot. */
  settleTo(m) {
    for (const b of this.bodies) this.world.removeShell(b.mesh);
    this.bodies = []; this.fuel = this.jet = null; this.lead = this.trail = null;
    this.takeTanks(m.tanks);
    applyGround(this.terrain, m.ground);
    for (const k of this.tanks) if (!k.alive && !this.world.tanks.get(k)?.dead) this.world.wreck(k);
  }

  living() { return this.tanks.filter(k => k.alive); }
  pay(k, amount) { k.cash += Math.round(amount); k.earned += Math.round(amount); }
  // These wait on game time, not wall time.
  wait(s) { return new Promise(done => this.timers.push({ s, done })); }
  quiet() { return new Promise(done => this.waiting.push({ still: 0, done })); }

  // ---- shooting ----
  fire(k, weapon) {
    if (k.stock[k.weapon] !== Infinity) k.stock[k.weapon]--;
    const kind = weapon.kind;
    this.mode = 'flight';
    this.flightYaw = k.heading;
    this.focus = { x: k.x, y: k.y, z: k.z };
    this.trailKept = weapon.smoke;
    let cells = 0;
    if (weapon.energy) { cells = Math.min(k.cells, k.stock.battery || 0); if (cells) k.stock.battery -= cells; }

    // Everything that starts at the tank itself.
    if (kind === 'riot' || kind === 'wedge') {
      this.jet = { k, w: weapon, y: k.y, heading: k.heading, t: 0 };
      this.world.shake += 1.6; sound.boom(weapon.r > 20 ? 16 : 10); sound.thud();
      return;
    }
    if (kind === 'plasma') return this.plasma(k, weapon, cells);

    const guide = k.guide;
    const mark = k.mark;
    k.guide = k.mark = null;           // the guidance slot empties after every shot
    let homing = null;
    if (guide && !UNGUIDED.has(kind) && k.stock[guide] > 0) {
      k.stock[guide]--;
      const target = guide === 'lazyboy' && mark ? { ...mark, y: this.terrain.heightAt(mark.x, mark.z), spot: true } : this.aimedAt(k);
      if (guide === 'ballistic') {
        const shot = solve(k, target, this.env, this.terrain, this.tanks, 0, [k.elevation]);
        if (shot && shot.miss < 6) { k.heading = this.flightYaw = shot.heading; k.power = shot.power; }
        else k.power = 100 + this.luck() * (topPower(k) - 100);
      } else homing = { id: guide, target };
    }
    const s = launch(k), d = direction(k.heading, k.elevation);
    this.world.tanks.get(k).kick = 1;
    if (kind === 'laser') return this.laser(s, d, { ...weapon, dmg: weapon.dmg + weapon.boost * cells }, k);
    const trigger = k.trigger && BORES.has(kind) && k.stock.trigger > 0;
    if (trigger && !--k.stock.trigger) k.trigger = false;
    this.world.muzzleFlash(s.x, s.y, s.z, d);
    this.world.shake += 0.5;
    sound.fire();
    this.trail = [];
    this.lead = this.addBody(s, k, weapon, { homing, trigger, leap: 0, start: s });
  }

  /** The living rival closest to where the gun points. */
  aimedAt(k) {
    return this.living().filter(o => o !== k).sort((a, b) => Math.abs(turnBetween(k.heading, headingTo(k, a))) - Math.abs(turnBetween(k.heading, headingTo(k, b))))[0];
  }

  addBody(s, owner, weapon, extra = {}) {
    const b = { ...s, owner, weapon, dead: false, ...extra };
    if (weapon.kind === 'roll') b.mesh = this.world.addBall(b.radius = 0.35 + weapon.r * 0.045);
    else b.mesh = this.world.addShell(extra.child ? 0.5 : weapon.r > 16 ? 1.3 : 0.75);
    this.bodies.push(b);
    return b;
  }

  stepBody(b) {
    if (b.fuse !== undefined) {        // a blast waiting its turn in a chain
      if ((b.fuse -= STEP) <= 0) { b.dead = true; this.explode(b.x, b.y, b.z, b.blast, b.owner); }
      return;
    }
    if (b.hold > 0) {                  // a warhead about to leap
      if ((b.hold -= STEP) <= 0) { b.mesh.visible = true; sound.fire(); }
      return;
    }
    if (b.rolling !== undefined) return this.roll(b);
    if (b.digging !== undefined) return this.dig(b);
    if (b.boring) return this.bore(b);
    const rising = b.vy > 0;
    if (b.homing) this.home(b);
    for (const k of this.tanks) if (k.alive && k.shield > 0 && GEAR[k.shieldType]?.push && !(k === b.owner && b.age < 1)) {
      const dx = b.x - k.x, dy = b.y - k.y - 1.5, dz = b.z - k.z, d = Math.hypot(dx, dy, dz);
      if (d < 13 && dy > 0) {          // upward only, so a fast shell still punches through
        b.vy += 330 * STEP * (1.2 - d / 13);
        this.wear(k, 30 * STEP);
        this.world.tanks.get(k).dome.material.uniforms.hot.value = 0.6;
      }
    }
    stepShell(b, this.env);
    if (b === this.lead && this.trail && !b.leap) this.trail.push(b.x, b.y, b.z);
    if (b.weapon.kind === 'mirv' && !b.child && rising && b.vy <= 0) {
      b.dead = true;
      sound.clank();
      const h = Math.atan2(b.vx, b.vz), { heads, spread } = b.weapon;
      for (let i = 0; i < heads; i++) {                   // one in the middle, the rest in a ring
        const a = h + (i / (heads - 1)) * 6.283, s = i ? spread : 0;
        const c = this.addBody(b, b.owner, b.weapon, { child: true, vx: b.vx + Math.sin(a) * s, vz: b.vz + Math.cos(a) * s });
        if (!i) this.lead = c;
      }
      return;
    }
    const hit = contact(b, this.terrain, this.tanks, b.owner);
    if (hit) this.land(b, hit);
  }

  /** Guidance. Each kind points the shell straight once its own condition is met. */
  home(b) {
    const g = b.homing, toward = (t, v) => {
      const dx = t.x - b.x, dy = t.y + 1.6 - b.y, dz = t.z - b.z, d = Math.hypot(dx, dy, dz) || 1;
      b.vx = dx / d * v; b.vy = dy / d * v; b.vz = dz / d * v;
    };
    if (g.id === 'heat') {
      g.lock = g.lock || this.living().find(k => k !== b.owner && Math.hypot(k.x - b.x, k.y + 1.6 - b.y, k.z - b.z) < 16);
      if (g.lock) toward(g.lock, Math.max(35, Math.hypot(b.vx, b.vy, b.vz)));
      return;
    }
    const t = g.target;
    if (t?.spot) { if (b.vy < 0 || g.on) { g.on = true; this.steer(b, t); } return; }
    if (!t?.alive) return;
    const above = b.y - t.y - 1.6, gap = flat(b, t), v = Math.max(40, Math.hypot(b.vx, b.vy, b.vz));
    if (g.id === 'horz') {
      if (g.was !== undefined && Math.sign(above) !== Math.sign(g.was)) g.on = true;
      g.was = above;
      if (g.on) { b.y = t.y + 1.6; toward(t, v); }
    } else if (g.id === 'vert') {
      if (above > 0 && gap < 3 || (g.was < 7 && gap > g.was && above > 0)) g.on = true;   // right over it, or as near as it will get
      g.was = gap;
      if (g.on) { b.vx = (t.x - b.x) * 6; b.vz = (t.z - b.z) * 6; b.vy = -v; }
    } else if (b.vy < 0 || g.on) { g.on = true; toward(t, v); }
  }

  /** Lazy Boy: fly to a spot on the ground, climbing over any hill in between. */
  steer(b, t) {
    const gap = flat(b, t), v = Math.max(45, Math.hypot(b.vx, b.vy, b.vz)), down = t.y - 2 - b.y;      // aim a little under the surface, to be sure of hitting it
    let clear = true;
    for (let s = 2; s < gap - 6 && clear; s += 2) clear = this.terrain.heightAt(lerp(b.x, t.x, s / gap), lerp(b.z, t.z, s / gap)) + 1.5 < b.y + down * s / gap;
    const out = gap || 1, dy = clear ? down : gap * 1.2, d = Math.hypot(gap, dy) || 1, f = clear ? 1 : 0.12;      // straight in, or pulling up
    b.vx = lerp(b.vx, (t.x - b.x) / out * gap / d * v, f); b.vz = lerp(b.vz, (t.z - b.z) / out * gap / d * v, f); b.vy = lerp(b.vy, dy / d * v, f);
  }

  /** A shell meets a raised shield. True when the shield dealt with it. */
  parry(b, k) {
    const g = GEAR[k.shieldType], w = b.weapon;
    if (w.pierce || b.trigger || !(g.stop || g.bounce) || (!g.sure && this.luck() < 0.1)) return false;
    this.focus = { x: k.x, y: k.y, z: k.z };
    this.world.tanks.get(k).dome.material.uniforms.hot.value = 1;
    sound.clank();
    this.wear(k, 5 + w.dmg * 0.2);
    if (g.stop) { b.dead = true; return true; }
    const n = { x: b.x - k.x, y: b.y - k.y - 1.6, z: b.z - k.z }, l = Math.hypot(n.x, n.y, n.z) || 1, into = (b.vx * n.x + b.vy * n.y + b.vz * n.z) / l;
    for (const c of ['x', 'y', 'z']) {
      b['v' + c] = (b['v' + c] - 2 * Math.min(0, into) * n[c] / l) * 0.75;
      b[c] += n[c] / l * (DOME + 0.4 - l);
    }
    b.homing = null;
    return true;
  }

  wear(k, amount) { k.shield -= amount; if (k.shield <= 0) { k.shield = 0; k.shieldType = null; } }

  land(b, hit) {
    const w = b.weapon, t = this.terrain, kind = w.kind;
    if (hit === 'gone') { b.dead = true; return; }
    if (hit === 'water') {
      b.dead = true;
      this.focus = { x: b.x, y: 1, z: b.z };
      this.world.splash(b.x, b.z, w.r > 16 ? 14 : 5); sound.splash();
      if (w.r > 16 && w.dmg && (kind !== 'mirv' || b.child)) this.explode(b.x, 0.5, b.z, { ...w, r: w.burst || w.r }, b.owner);
      return this.leapOn(b);
    }
    if (hit.shield > 0 && hit !== b.owner && this.parry(b, hit)) { if (b.dead) this.leapOn(b); return; }
    if (hit === 'ground' && t.heightAt(b.x, b.z) - b.y < 3) b.y = t.heightAt(b.x, b.z);   // deeper than that, it was fired from under the earth
    this.focus = { x: b.x, y: b.y, z: b.z };
    if (kind === 'mirv' && !b.child) { b.dead = true; return this.fizzle(b); }
    if (kind === 'roll' && hit === 'ground') { b.rolling = 0; b.vy = 0; b.vx *= 0.3; b.vz *= 0.3; sound.thud(); return; }
    if (hit === 'ground' && BORES.has(kind) && !b.trigger) { b.boring = true; b.mesh.visible = false; sound.thud(); return; }
    this.burst(b, hit);
  }

  /** Shells keep going a little way into the ground, and can come out of the far side of a thin ridge. */
  bore(b) {
    const f = Math.exp(-22 * STEP);
    b.vx *= f; b.vy *= f; b.vz *= f;
    b.x += b.vx * STEP; b.y += b.vy * STEP; b.z += b.vz * STEP; b.age += STEP;
    const hit = contact(b, this.terrain, this.tanks, b.owner);
    if (!hit && this.terrain.inside(b.x, b.z)) { b.boring = false; b.mesh.visible = true; return; }
    if (hit !== 'ground' || Math.hypot(b.vx, b.vy, b.vz) < 10 || b.y < 0.5) this.burst(b, hit === 'ground' ? 'buried' : hit);
  }

  fizzle(b) {
    sound.thud();
    for (let i = 0; i < 14; i++) this.world.chip(b.x, b.y + 0.5, b.z, 7, 0.15, this.world.theme.soil[1]);
  }

  burst(b, hit) {
    const w = b.weapon, t = this.terrain, kind = w.kind, top = Math.max(b.y, t.heightAt(b.x, b.z));
    b.dead = true;
    this.focus = { x: b.x, y: b.y, z: b.z };
    if (kind === 'dig' || kind === 'hog') {
      if (hit !== 'ground' && kind === 'dig') return this.fizzle(b);      // Sandhogs dive under the tank instead
      sound.thud();
      for (let i = 0; i < w.heads; i++) {
        const c = this.addBody(b, b.owner, w, { child: true, dead: false, digging: 0, way: (i / w.heads) * 6.283 + this.luck() });
        c.mesh.visible = false;
        if (!i) this.lead = c;
      }
    } else if (kind === 'pile' || kind === 'mud') {
      if (kind === 'pile') t.ball(b.x, b.y, b.z, w.r); else t.fill(b.x, b.z, w.r, top + 2);
      this.world.shake += 1; sound.boom(12); sound.thud();
      this.focus.r = w.r;
      for (let i = 0; i < 90; i++) {
        const a = Math.random() * 6.283, s = Math.random() * w.r;
        this.world.soft(this.world.smoke, b.x + Math.cos(a) * s, b.y + 3, b.z + Math.sin(a) * s, { vx: Math.cos(a) * 5, vy: Math.random() * 9, vz: Math.sin(a) * 5, size: [2, 7], span: 1.8, colour: [this.world.theme.soil[1]], alpha: 0.5 });
        this.world.chip(b.x, b.y + 5, b.z, 16, 0.3, this.world.theme.soil[i % 2]);
      }
    } else if (kind === 'tracer') {
      this.fizzle(b);
    } else if (kind === 'fire') {
      // Fuel that goes off underground spreads less.
      const deep = clamp((top - b.y) / 4, 0, 0.6), hot = w.heat > 1;
      this.world.explosion(b.x, top, b.z, hot ? 9 : 6); sound.boom(hot ? 11 : 7); this.world.clearScenery(b.x, b.z, hot ? 9 : 6);
      this.fuel = new Fuel(t, b.owner, w.heat);
      this.fuel.pour(b.x, b.z, hot ? 6.5 : 4.5, w.fuel * (1 - deep));
      Object.assign(this.focus, { r: hot ? 12.5 : 9, pitch: 0.62 });      // look down into the pool
    } else if (kind === 'funky') {
      const blast = () => ({ r: w.burst, dmg: w.dmg, tint: `hsl(${Math.floor(this.luck() * 360)},95%,55%)` });
      this.explode(b.x, b.y, b.z, blast(), b.owner, top);
      this.focus.r = w.r * 0.5;
      for (let i = 1; i < w.bursts; i++) {
        const a = this.luck() * 6.283, d = Math.sqrt(this.luck()) * (w.r - w.burst), x = b.x + Math.cos(a) * d, z = b.z + Math.sin(a) * d, y = t.heightAt(x, z);
        if (y > 0) this.addBody({ x, y, z, vx: 0, vy: 1, vz: 0, age: 1 }, b.owner, w, { child: true, fuse: 0.12 + i * 0.13, blast: blast() }).mesh.visible = false;
      }
    } else if (kind === 'leap') {
      this.explode(b.x, b.y, b.z, { ...w, r: w.steps[b.leap] }, b.owner, top);
      b.top = top;
      this.leapOn(b, hit);
    } else {
      this.explode(b.x, b.y, b.z, w, b.owner, top);
    }
  }

  /** LeapFrog: the next warhead takes off from where the last one went off, and goes half as far. */
  leapOn(b, struck) {
    if (b.weapon.kind !== 'leap' || b.leap >= 2) return;
    const v = Math.hypot(b.vx, b.vz) > 0.01 ? b : b.start, d = Math.hypot(v.vx, v.vz) || 1;
    const hop = (b.hop ?? flat(b.start, b)) / 2, e = 55 * DEG;
    const speed = Math.sqrt(hop * GRAVITY * this.env.gravity / Math.sin(2 * e)), out = speed * Math.cos(e);
    this.lead = this.addBody({ x: b.x, y: Math.max(b.y, b.top ?? 0) + 0.8, z: b.z, vx: v.vx / d * out, vy: speed * Math.sin(e), vz: v.vz / d * out, age: 0 },
      b.owner, b.weapon, { start: b.start, trigger: b.trigger, leap: b.leap + 1, hop, skip: struck, hold: 0.35 });
    this.lead.mesh.visible = false;
  }

  roll(b) {
    const s = this.terrain.slopeAt(b.x, b.z);
    b.rolling += STEP; b.age += STEP;
    const f = 1 - 0.7 * STEP;
    b.vx = (b.vx + s.x * 42 * STEP) * f; b.vz = (b.vz + s.z * 42 * STEP) * f;
    b.x += b.vx * STEP; b.z += b.vz * STEP;
    b.y = this.terrain.heightAt(b.x, b.z) + b.radius;
    if (b.y < b.radius) return this.land(b, 'water');
    const hit = contact({ ...b, age: 1 }, this.terrain, this.tanks, null);
    if (hit?.shield > 0 && b.rolling < 7) {              // rolls off a shield and carries on
      const d = flat(b, hit) || 1, nx = (b.x - hit.x) / d, nz = (b.z - hit.z) / d;
      b.x = hit.x + nx * (DOME + 0.3); b.z = hit.z + nz * (DOME + 0.3);
      b.vx = nx * 9 - nz * 5; b.vz = nz * 9 + nx * 5;
      this.world.tanks.get(hit).dome.material.uniforms.hot.value = 1;
      return;
    }
    if ((hit && hit !== 'ground') || b.rolling > 7 || (b.rolling > 0.7 && Math.hypot(b.vx, b.vz) < 1.6)) {
      b.dead = true;
      this.explode(b.x, b.y, b.z, b.weapon, b.owner);
    }
  }

  /** One tunnelling warhead. Diggers wander; Sandhogs make for a tank in reach and go off under it. */
  dig(b) {
    const w = b.weapon, hog = w.kind === 'hog';
    b.digging += STEP;
    const prey = hog && this.living().filter(k => flat(k, b) < w.reach).sort((a, c) => flat(a, b) - flat(c, b))[0];
    if (prey && flat(prey, b) < 1.6) {
      b.dead = true;
      return this.explode(prey.x, prey.y - 0.5, prey.z, { r: 3.4, dmg: w.dmg, under: true }, b.owner, prey.y);
    }
    if (b.digging > (hog ? w.reach / 16 + 0.4 : w.life)) { b.dead = true; return; }
    if (prey) b.way = Math.atan2(prey.x - b.x, prey.z - b.z) + Math.sin(b.digging * 9 + b.way) * 0.3;
    else b.way += (this.luck() - 0.5) * 0.35;
    b.x += Math.sin(b.way) * 16 * STEP; b.z += Math.cos(b.way) * 16 * STEP;
    b.y = this.terrain.heightAt(b.x, b.z) - 2;
    if (b.y < -1.5) { b.dead = true; return; }
    if ((b.puffAt = (b.puffAt || 0) + STEP) > 0.08) {
      b.puffAt = 0;
      this.terrain.drill(b.x, b.z, 2.6, 1.3);
      for (let i = 0; i < 2; i++) this.world.chip(b.x, b.y + 2.5, b.z, 9, 0.25, this.world.theme.soil[i % 2]);
      this.world.shake = Math.max(this.world.shake, 0.3);
    }
  }

  plasma(k, w, cells) {
    const r = w.r + (w.full - w.r) * cells / 9;
    sound.zap();
    this.world.plasma(k.x, k.y, k.z, r);
    this.focus.r = r;
    for (const o of this.living()) if (o !== k) {
      const d = Math.max(0, Math.hypot(o.x - k.x, o.y - k.y, o.z - k.z) - BODY);
      if (d < r) this.hurt(o, w.dmg * (1 - (d / r) ** 3), k);
    }
  }

  laser(s, d, w, owner, length = 300) {
    sound.zap();
    this.world.beam(s, d, length);
    this.world.shake += 0.8;
    const struck = new Set();
    for (let i = 0; i < length; i++) {
      const x = s.x + d.x * i, y = s.y + d.y * i, z = s.z + d.z * i;
      if (!this.terrain.inside(x, z)) break;
      if (i % 2 === 0 && y < this.terrain.heightAt(x, z)) {
        this.terrain.carve(x, y, z, 2.2);
        this.world.soft(this.world.fire, x, y + 1, z, { vy: 6, size: [2, 1], span: 0.6, colour: ['#ffb070', '#c02a05'], glow: 2 });
      }
      for (const k of this.living()) if (k !== owner && !struck.has(k) && Math.hypot(k.x - x, k.y + 1.6 - y, k.z - z) < w.r) { struck.add(k); this.focus = { x: k.x, y: k.y, z: k.z }; if (!(k.shield > 0 && GEAR[k.shieldType].laserproof)) this.hurt(k, w.dmg, owner, true); }
    }
    this.world.clearScenery(s.x + d.x * 3, s.z + d.z * 3, 2);
  }

  explode(x, y, z, w, owner, surface = y) {
    if (w.kind === 'strip') this.world.dirtBurst(x, Math.max(y, surface - 2), z, w.r);
    else this.world.explosion(x, Math.max(y, surface - 2), z, w.r, w.tint);
    this.terrain.carve(x, y, z, w.r, w.kind !== 'strip');
    this.world.clearScenery(x, z, w.r);
    sound.boom(w.r);
    if (this.mode === 'flight') this.focus = { x, y: Math.max(y, 1), z, r: w.r };
    if (w.dmg) for (const k of this.living()) {
      const d = Math.max(0, Math.hypot(k.x - x, k.y + 1.6 - y, k.z - z) - BODY);
      if (d < w.r) this.hurt(k, w.dmg * (1 - (d / w.r) ** 1.4), owner, w.under);
    }
  }

  /** `through` means shields do not help: falls, lasers, charges set off underneath. */
  hurt(k, amount, by, through) {
    if (amount < 0.5 || !k.alive || k.hp <= 0) return;      // whoever finished a tank keeps the credit
    if (k.shield > 0 && !through) {
      const soak = Math.min(k.shield, amount);
      k.shield -= soak; amount -= soak;
      if (k.shield <= 0) k.shieldType = null;
      this.world.tanks.get(k).dome.material.uniforms.hot.value = 1;
      sound.clank();
      if (amount < 0.5) return;
    }
    const dealt = Math.min(k.hp, amount);
    k.hp = k.hp - amount < 0.5 ? 0 : k.hp - amount;
    k.hurtBy = by;
    if (by && by !== k) { by.dealt += dealt; this.pay(by, dealt * PAY.damage); }
    this.ui.damage(k, amount);
  }

  /** Shields and batteries act now and are used up. Guidance, triggers and parachutes are switches. */
  useGear(k, id) {
    const g = GEAR[id];
    if (!g || !(k.stock[id] > 0)) return;
    this.guest?.gear(id);
    if (g.guide) { k.guide = k.guide === id ? null : id; k.mark = null; }
    else if (id === 'trigger') k.trigger = !k.trigger;
    else if (id === 'parachute') k.packed = !k.packed;
    else if (id === 'battery') { if (k.hp >= 100) return; k.hp = Math.min(100, k.hp + 10); k.stock[id]--; }
    else if (isShield(g)) { if (k.shieldType === id && k.shield >= g.absorb) return; k.shield = g.absorb; k.shieldType = id; k.stock[id]--; }
    else return;
    sound.clank();
  }

  fallDamage(drop) { return Math.max(0, (drop - 5) * 3); }

  /** Drive with fuel. turn and go are -1..1. Returns false when stuck. */
  drive(k, turn, go, dt) {
    if (!(k.stock.fuel > 0) || k.buried || k.vy) return false;
    k.hull = (k.hull + turn * 70 * dt + 360) % 360;
    k.heading = (k.heading + turn * 70 * dt + 360) % 360;
    if (!go) return true;
    const d = direction(k.hull, 0), step = go * 9 * dt, x = k.x + d.x * step, z = k.z + d.z * step, h = this.terrain.heightAt(x, z);
    const ahead = this.terrain.heightAt(k.x + d.x * go * 1.5, k.z + d.z * go * 1.5);
    if (h < 1.2 || (ahead - k.y) / 1.5 > 1.05) return false;
    if (this.tanks.some(o => o !== k && flat(o, { x, z }) < BODY * 2)) return false;
    k.x = x; k.z = z; if (h > k.y) k.y = h;
    k.stock.fuel = Math.max(0, k.stock.fuel - Math.abs(step) / PX * (1 + 2 * Math.max(0, (ahead - k.y) / 1.5)));
    if (Math.random() < dt * 18) this.world.soft(this.world.smoke, x - d.x * 3 * go, h + 0.6, z - d.z * 3 * go, { vy: 1.5, size: [1, 3.5], span: 1, colour: [this.world.theme.soil[1]], alpha: 0.35 });
    return true;
  }

  // ---- per frame ----
  update(dt) {
    this.lag += dt;
    for (; this.lag >= TICK; this.lag -= TICK) this.tick(TICK);
    for (const b of this.bodies) {
      b.mesh.position.set(b.x, b.y, b.z);
      if (b.rolling !== undefined) this.world.spin(b.mesh, b.vx * dt / b.radius, b.vz * dt / b.radius);
      else this.world.point(b.mesh, b.vx, b.vy, b.vz);
      if (b.digging === undefined) this.world.soft(this.world.smoke, b.x, b.y, b.z, { size: [0.7, 2.6], span: 1.3, colour: ['#e8e4dc', '#b9b5ae'], alpha: 0.34 });
    }
    if (this.trailKept && this.trail) this.world.setTrail(this.trail, this.active.colour);
    this.world.setFuel(this.fuel);
    this.world.setMark(this.mode === 'aim' && this.mine(this.active) ? this.active.mark : null);
    if (this.glide && this.mode === 'aim') this.follow(dt);
    this.drawAim();
    this.moveCamera(dt);
    this.world.update(dt, this.env.wind);
  }

  /** Ease a tank somebody else is aiming towards the last position they sent. */
  follow(dt) {
    const { k, to } = this.glide, f = 1 - Math.exp(-dt * 12);
    for (const key of ['heading', 'hull']) k[key] = (k[key] + turnBetween(k[key], to[key]) * f + 360) % 360;
    for (const key of ['elevation', 'x', 'z']) k[key] = lerp(k[key], to[key], f);
  }

  /** One step of the rules. */
  tick(dt) {
    for (const t of [...this.timers]) if ((t.s -= dt) <= 0) { this.timers.splice(this.timers.indexOf(t), 1); t.done(); }
    this.tween?.(dt);

    this.owed += dt;
    for (; this.owed >= STEP; this.owed -= STEP) for (const b of [...this.bodies]) if (!b.dead) this.stepBody(b);
    for (const b of this.bodies) if (b.dead) this.world.removeShell(b.mesh);
    this.bodies = this.bodies.filter(b => !b.dead);
    if (!this.bodies.includes(this.lead)) this.lead = this.bodies[0] || null;
    this.burn(dt);
    this.sweep(dt);
    if (this.terrain.moving) this.terrain.slump();
    if (this.mode !== 'title') for (const k of this.living()) this.settle(k, dt);

    if (this.waiting.length) {
      const busy = this.bodies.length || this.fuel || this.jet || this.terrain.moving || this.tanks.some(k => k.alive && k.vy);
      const hold = this.focus?.r > 16 ? 3.4 : 1.4;             // let a big cloud climb before moving on
      for (const w of [...this.waiting]) if ((w.still = busy ? 0 : w.still + dt) > hold) {
        this.waiting.splice(this.waiting.indexOf(w), 1);
        if (this.trail?.length) {
          this.active.last = this.trail.slice(-3);
          if (this.trailKept) this.world.setTrail(this.trail, this.active.colour);
        }
        this.trail = null;
        w.done();
      }
    }
  }

  burn(dt) {
    const W = this.world, fuel = this.fuel;
    if (fuel) {
      if (!fuel.step(dt)) this.fuel = null;
      for (const k of this.living()) if (!k.buried) {
        const heat = fuel.burnAt(k) * dt;
        if (heat) { k.heat += heat; k.heatBy = fuel.owner; }
      }
      W.flames(fuel, dt);
    }
    for (const k of this.living()) if (k.heat > 10 || (k.heat > 0 && !this.fuel)) { this.hurt(k, k.heat, k.heatBy); k.heat = 0; }
  }

  /** Riot weapons and dirt charges: a wedge of earth on the move, spreading out from the turret. */
  sweep(dt) {
    const s = this.jet;
    if (!s) return;
    const { k, w } = s, R = w.r * Math.min(1, (s.t += dt) / 0.4);
    if (w.kind === 'riot') { this.terrain.clear(k.x, k.z, w.r, s.y, s.heading, w.half, R); k.buried = false; this.world.clearScenery(k.x, k.z, 6); }
    this.world.jet(k.x, s.y, k.z, s.heading, w.half, R, s.t);
    if (R < w.r) return;
    if (w.kind === 'wedge') this.terrain.wedge(k.x, k.z, w.r, s.heading, w.half, w.height);
    this.jet = null;
  }

  /** Tanks ride gently rising ground, get buried by a sudden load, and fall when undermined. */
  settle(k, dt) {
    const h = this.terrain.heightAt(k.x, k.z);
    if (h > k.y + 1.8) { k.buried = true; k.vy = 0; return; }
    k.buried = false;
    if (k.y > h + 0.05) {
      if (!k.vy) k.fallFrom = k.y;
      if (!k.floating && k.stock.parachute > 0 && !k.packed && this.fallDamage(k.fallFrom - h) > 5) { k.floating = true; k.stock.parachute--; }
      k.vy = k.floating ? 8 : (k.vy || 0) + 36 * dt;
      k.y -= k.vy * dt;
    }
    if (k.y <= h + 0.05) {
      if (k.vy) {
        const harm = this.fallDamage(k.fallFrom - h);
        if (!k.floating && harm > 0) { this.hurt(k, harm, this.active, true); sound.thud(); }
        k.vy = 0; k.floating = false;
      }
      k.y = h;
    }
  }

  drawAim() {
    const w = this.world, k = this.active, guide = this.options?.guide;
    if (this.mode === 'title') w.setTrail(null);
    if (this.mode !== 'aim' || !this.mine(k) || guide === 'off') { w.aimDots.count = 0; this.aimKey = ''; return; }
    const key = [k.heading, k.elevation, k.power, k.x, k.y, k.z].join();
    if (key === this.aimKey) return;
    this.aimKey = key;
    const trace = [];
    forecast(k, k.heading, k.elevation, k.power, this.env, this.terrain, this.tanks, { trace, until: guide === 'full' ? 16 : 0.9 });
    w.setDots(w.aimDots, trace, guide === 'full' ? 7 : 6);
  }

  moveCamera(dt) {
    const g = this.world.goal, k = this.active, L = this.look, tall = innerWidth < innerHeight ? 1.4 : 1;
    if (this.mode === 'title') Object.assign(g, { x: 0, y: 14, z: 0, yaw: g.yaw + dt * 4, pitch: 0.24, dist: 205 * tall, speed: 2.5 });
    else if (this.mode === 'overview' || this.bird) Object.assign(g, { x: 0, y: 6, z: 0, yaw: (k?.heading ?? 0) + L.yaw, pitch: clamp(L.pitch + 0.6, 0.3, 1.5), dist: 230 * tall, speed: 4 });
    else if (this.mode === 'aim' && k) {
      const d = direction(k.heading, 0);
      Object.assign(g, { x: k.x + d.x * 5, y: k.y - L.dist * 0.05 + (k.buried ? 8 : 0), z: k.z + d.z * 5, yaw: k.heading + L.yaw, pitch: L.pitch, dist: L.dist, speed: 5 });
    } else {
      const f = this.mode === 'flight' && this.lead ? this.lead : this.focus, r = !this.lead && this.focus?.r || 0;
      if (f) Object.assign(g, { x: f.x, y: f.y + 2 + r * (r > 16 ? 1.2 : 0.8), z: f.z, yaw: (this.flightYaw ?? 0) + L.yaw, pitch: this.lead ? (this.lead.leap ? 0.6 : 0.3) : f.pitch ?? 0.36, dist: this.lead ? (this.lead.leap ? 62 : 34) : Math.max(48, r * (r > 16 ? 6 : 5)), speed: this.lead ? 7 : 3 });
    }
  }
}
export { HALF };
