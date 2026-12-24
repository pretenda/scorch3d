// Match rules: turns, shells in flight, damage, money. Drawing goes through World, controls through UI.
import { Terrain, SHAPE_NAMES, HALF } from './terrain.js';
import { World, THEMES } from './world.js';
import { WEAPONS, GEAR, startingStock } from './weapons.js';
import { launch, stepShell, contact, forecast, topPower, STEP, BODY } from './ballistics.js';
import { planTurn, shopFor } from './ai.js';
import { clamp, headingTo, lerp, makeRng, turnBetween, direction } from './util.js';
import { sound } from './audio.js';

export const PAY = { damage: 40, kill: 4000, win: 5000, round: 1000 };
const LINES = ['Mind your paintwork.', 'This one has your name on it.', 'Hold still a moment.', 'I measured twice.', 'Wind, do your worst.',
  'Try not to take it personally.', 'That hill was in my way.', 'I hope you packed a parachute.', 'Somebody hold my tea.', 'Close your hatch.'];
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class Game {
  constructor(canvas) {
    this.world = new World(canvas);
    this.tanks = [];
    this.env = { wind: { x: 2, z: 1 }, gravity: 1 };
    this.look = { yaw: 0, pitch: 0.36, dist: 27 };
    this.match = 0;                    // bumped to abandon a running match
    this.reset();
    this.buildMap(Math.floor(Math.random() * 1e9));
  }

  /** Drop everything in flight. A match that was waiting on any of it simply never resumes. */
  reset() {
    this.match++;
    for (const b of this.bodies || []) this.world.removeShell(b.mesh);
    this.bodies = []; this.flames = []; this.waiting = []; this.timers = [];
    this.tween = this.fireNow = this.active = this.lead = this.trail = null;
    this.mode = 'title';
  }

  buildMap(seed) {
    const rng = makeRng(seed), names = Object.keys(THEMES);
    this.themeAt = (this.themeAt ?? Math.floor(rng() * names.length)) + 1;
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
    this.tanks = saved.tanks.map(k => ({ ...k, stock: { ...k.stock, light: Infinity } }));
    this.play(true);
  }

  saved() {
    return { options: this.options, round: this.round, tanks: this.tanks.map(({ name, driver, colour, cash, wins, kills, dealt, earned, stock, stocked }) =>
      ({ name, driver, colour, cash, wins, kills, dealt, earned, stock, stocked })) };
  }

  async play(resumed = false) {
    const id = this.match, live = () => id === this.match;
    for (; this.round < this.options.rounds; this.round++) {
      if (!resumed) for (const k of this.tanks) { k.stocked = k.driver !== 'human'; if (k.stocked) shopFor(k); }
      resumed = false;
      this.mode = 'title';
      for (const k of this.tanks) if (!k.stocked) {
        await this.ui.shop(this, k);
        if (!live()) return;
        k.stocked = true;
      }
      await this.playRound(live);
      if (!live()) return;
      if (this.round + 1 < this.options.rounds) { await this.ui.standings(this); if (!live()) return; }
    }
    this.mode = 'title';
    this.ui.results(this);
  }

  async playRound(live) {
    this.buildMap(Math.floor(Math.random() * 1e9));
    this.world.clearTanks();
    this.world.setDots(this.world.trailDots, [], 1);
    this.env.gravity = this.options.gravity;
    const spots = this.terrain.spawnPoints(this.tanks.length, this.rng).sort(() => Math.random() - 0.5);
    this.tanks.forEach((k, i) => {
      Object.assign(k, { x: spots[i].x, z: spots[i].z, hp: 100, alive: true, shield: 0, deflect: false, guided: false, buried: false, vy: 0, heat: 0,
        floating: false, active: false, elevation: 45, power: 500, weapon: 'light', grudge: null, tries: 0, last: null, hurtBy: null });
      k.y = this.terrain.heightAt(k.x, k.z);
      k.heading = k.hull = Math.round(headingTo(k, { x: 0, z: 0 }));
      this.world.addTank(k);
      this.world.clearScenery(k.x, k.z, 7);
    });
    const a = Math.random() * 6.283, w = this.options.wind * Math.random() * 0.8;
    this.env.wind = { x: Math.cos(a) * w, z: Math.sin(a) * w };
    const order = [...this.tanks].sort(() => Math.random() - 0.5);
    this.mode = 'overview';
    this.ui.round(this);
    this.ui.say(`Round ${this.round + 1} of ${this.options.rounds}`);
    await this.wait(2.6);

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
    this.ui.say(winner ? `${winner.name} wins the round` : 'Nobody left standing');
    this.mode = 'watch';
    await this.wait(3.4);
    if (!live()) return;
    for (const k of this.tanks) {
      this.pay(k, PAY.round);
      k.interest = Math.round(k.cash * this.options.interest);   // whatever you did not spend grows
      k.cash += k.interest;
    }
    this.ui.say('');
  }

  async takeTurn(k, live) {
    this.active = k; k.active = true;
    k.power = Math.min(k.power, topPower(k));
    this.mode = 'aim';
    this.look.yaw = 0;
    this.ui.turn(this, k);
    if (k.driver === 'human') {
      this.ui.say(k.buried ? `${k.name}, you are buried. Clear the earth or dig out the hard way` : `${k.name}, your turn`);
      sound.clank();
      await new Promise(go => { this.fireNow = go; });
      this.fireNow = null;
    } else {
      this.ui.say(Math.random() < 0.3 ? `${k.name}: “${LINES[Math.floor(Math.random() * LINES.length)]}”` : `${k.name} is taking aim`);
      await this.wait(0.8);
      const plan = planTurn(k, this.tanks, this.env, this.terrain);
      if (plan.gear) this.useGear(k, plan.gear);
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
      Object.assign(k, { heading: plan.heading, elevation: plan.elevation, power: plan.power, weapon: plan.weapon });
      await this.wait(0.3);
    }
    if (!live()) return;
    const weapon = WEAPONS[k.weapon];
    this.ui.busy(this, k);
    this.ui.say(k.driver === 'human' ? '' : `${k.name} fires: ${weapon.name}`);
    this.fire(k, weapon);
    await this.quiet();
    // A tank that is finished goes up, and can take others with it.
    for (let out; live() && (out = this.tanks.find(o => o.alive && o.hp <= 0));) {
      out.alive = false;
      const by = out.hurtBy;
      if (by && by !== out) { by.kills++; this.pay(by, PAY.kill); }
      this.focus = { x: out.x, y: out.y, z: out.z };
      this.mode = 'watch';
      this.ui.say(by === out ? `${out.name} did that to themselves` : `${out.name} is out`);
      await this.wait(0.7);
      if (!live()) return;
      this.world.wreck(out);
      this.explode(out.x, out.y + 1.2, out.z, { r: 8, dmg: 28 }, by || out);
      await this.quiet();
    }
    k.active = false;
    if (!(k.stock[k.weapon] > 0)) k.weapon = 'light';
  }

  living() { return this.tanks.filter(k => k.alive); }
  pay(k, amount) { k.cash += Math.round(amount); k.earned += Math.round(amount); }
  // These wait on game time, not wall time.
  wait(s) { return new Promise(done => this.timers.push({ s, done })); }
  quiet() { return new Promise(done => this.waiting.push({ still: 0, done })); }

  // ---- shooting ----
  fire(k, weapon) {
    if (k.stock[k.weapon] !== Infinity) k.stock[k.weapon]--;
    this.mode = 'flight';
    this.flightYaw = k.heading;
    this.focus = { x: k.x, y: k.y, z: k.z };
    const s = launch(k), d = direction(k.heading, k.elevation);
    if (weapon.kind === 'clear') {
      this.terrain.clear(k.x, k.z, weapon.r, k.y);
      k.buried = false;
      this.world.clearScenery(k.x, k.z, weapon.r);
      for (let i = 0; i < 90; i++) this.world.chip(k.x, k.y + 2, k.z, 20, 0.35, this.world.theme.soil[i % 2]);
      this.world.shake += 1; sound.boom(9);
      return;
    }
    this.world.tanks.get(k).kick = 1;
    if (weapon.kind === 'laser') return this.laser(s, d, weapon, k);
    this.world.muzzleFlash(s.x, s.y, s.z, d);
    this.world.shake += 0.5;
    sound.fire();
    this.trail = [];
    if (k.guided) { k.guided = false; s.seek = this.aimedAt(k); }
    this.lead = this.addBody(s, k, weapon);
  }

  /** The living rival closest to where the gun points. */
  aimedAt(k) {
    return this.living().filter(o => o !== k).sort((a, b) => Math.abs(turnBetween(k.heading, headingTo(k, a))) - Math.abs(turnBetween(k.heading, headingTo(k, b))))[0];
  }

  addBody(s, owner, weapon, extra = {}) {
    const b = { ...s, owner, weapon, dead: false, ...extra };
    b.mesh = this.world.addShell(extra.child ? 0.5 : weapon.r > 16 ? 1.3 : 0.75);
    this.bodies.push(b);
    return b;
  }

  stepBody(b) {
    if (b.rolling !== undefined) return this.roll(b);
    if (b.digging !== undefined) return this.burrow(b);
    const rising = b.vy > 0;
    if (b.seek?.alive && b.vy < 0) {
      // steer so that the shell's landing point drifts onto the target
      const t = Math.max(0.25, (b.y - b.seek.y) / Math.max(12, -b.vy)), ax = (b.seek.x - b.x) / t - b.vx, az = (b.seek.z - b.z) / t - b.vz;
      const m = Math.min(1, 55 / (Math.hypot(ax, az) + 0.01));
      b.vx += ax * m * STEP * 1.6; b.vz += az * m * STEP * 1.6;
    }
    for (const k of this.tanks) if (k.alive && k.deflect && k.shield > 0 && !(k === b.owner && b.age < 1)) {
      const dx = b.x - k.x, dy = b.y - k.y - 1.5, dz = b.z - k.z, d = Math.hypot(dx, dy, dz);
      if (d < 11) {
        const f = 260 * STEP * (1.2 - d / 11) / d;
        b.vx += dx * f; b.vy += dy * f; b.vz += dz * f;
        k.shield = Math.max(0, k.shield - 25 * STEP);
        this.world.tanks.get(k).dome.material.uniforms.hot.value = 0.6;
      }
    }
    stepShell(b, this.env);
    if (b === this.lead && this.trail) this.trail.push(b.x, b.y, b.z);
    if (b.weapon.kind === 'mirv' && !b.child && rising && b.vy <= 0) {
      b.dead = true;
      sound.clank();
      const h = Math.hypot(b.vx, b.vz) || 1;
      for (let i = -2; i <= 2; i++) {
        const side = i * 5.5, along = Math.abs(i) * -2.5;
        const c = this.addBody(b, b.owner, b.weapon, { child: true, vx: b.vx + (-b.vz / h) * side + (b.vx / h) * along, vz: b.vz + (b.vx / h) * side + (b.vz / h) * along });
        if (!i) this.lead = c;
      }
      return;
    }
    const hit = contact(b, this.terrain, this.tanks, b.owner);
    if (hit) this.land(b, hit);
  }

  land(b, hit) {
    const w = b.weapon, t = this.terrain, kind = b.child && w.kind !== 'mirv' ? 'blast' : w.kind;
    if (hit === 'gone') { b.dead = true; return; }
    if (hit === 'water') {
      b.dead = true;
      this.focus = { x: b.x, y: 1, z: b.z };
      this.world.splash(b.x, b.z, w.r > 16 ? 14 : 5); sound.splash();
      if (w.r > 16 && w.dmg) this.explode(b.x, 0.5, b.z, w, b.owner);
      return;
    }
    if (hit === 'ground') b.y = t.heightAt(b.x, b.z);
    this.focus = { x: b.x, y: b.y, z: b.z };
    if (kind === 'roll' && hit === 'ground') { b.rolling = 0; b.vy = 0; b.vx *= 0.3; b.vz *= 0.3; sound.thud(); return; }
    if (kind === 'burrow' && hit === 'ground') { b.digging = 0; b.mesh.visible = false; sound.thud(); return; }
    if (kind === 'hop') {
      b.hops = (b.hops || 0) + 1;
      this.explode(b.x, b.y, b.z, w, b.owner);
      if (b.hops < 3) { b.vy = Math.max(17, Math.abs(b.vy) * 0.5); b.vx *= 0.6; b.vz *= 0.6; b.y += 3; return; }
      b.dead = true; return;
    }
    b.dead = true;
    if (kind === 'dig') {
      t.drill(b.x, b.z, w.r, w.depth);
      this.explode(b.x, Math.max(2, b.y - w.depth * 0.5), b.z, w, b.owner, b.y);
    } else if (kind === 'pile' || kind === 'mud') {
      if (kind === 'pile') t.pile(b.x, b.z, w.r, w.height); else t.fill(b.x, b.z, w.r, b.y + 3);
      this.world.shake += 1; sound.boom(12); sound.thud();
      for (let i = 0; i < 90; i++) {
        const a = Math.random() * 6.283, s = Math.random() * w.r;
        this.world.soft(this.world.smoke, b.x + Math.cos(a) * s, b.y + 3, b.z + Math.sin(a) * s, { vx: Math.cos(a) * 5, vy: Math.random() * 9, vz: Math.sin(a) * 5, size: [2, 7], span: 1.8, colour: [this.world.theme.soil[1]], alpha: 0.5 });
        this.world.chip(b.x, b.y + 5, b.z, 16, 0.3, this.world.theme.soil[i % 2]);
      }
    } else if (kind === 'strip') {
      this.explode(b.x, b.y, b.z, w, b.owner);
    } else if (kind === 'tracer') {
      sound.thud();
      for (let i = 0; i < 14; i++) this.world.chip(b.x, b.y + 0.5, b.z, 7, 0.15, this.world.theme.soil[1]);
    } else if (kind === 'fire') {
      this.world.explosion(b.x, b.y, b.z, 5); sound.boom(6); this.world.clearScenery(b.x, b.z, 6);
      for (let i = 0; i < w.drops; i++) {
        const a = Math.random() * 6.283, d = Math.random() * w.r;
        this.flames.push({ x: b.x + Math.cos(a) * d, z: b.z + Math.sin(a) * d, vx: Math.cos(a) * d, vz: Math.sin(a) * d, life: 0, span: 3 + Math.random() * 2, owner: b.owner });
      }
    } else {
      this.explode(b.x, b.y, b.z, w, b.owner);
      if (kind === 'cluster') for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 6.283 + Math.random() * 0.5, s = 7 + Math.random() * 9;
        const c = this.addBody({ x: b.x, y: b.y + 3, z: b.z, vx: Math.cos(a) * s, vy: 20 + Math.random() * 10, vz: Math.sin(a) * s, age: 1 }, b.owner, w, { child: true });
        if (!i) this.lead = c;
      }
    }
  }

  roll(b) {
    const s = this.terrain.slopeAt(b.x, b.z);
    b.rolling += STEP; b.age += STEP;
    const f = 1 - 0.7 * STEP;
    b.vx = (b.vx + s.x * 42 * STEP) * f; b.vz = (b.vz + s.z * 42 * STEP) * f;
    b.x += b.vx * STEP; b.z += b.vz * STEP;
    b.y = this.terrain.heightAt(b.x, b.z) + 0.6;
    if (b.y < 0.6) return this.land(b, 'water');
    const hit = contact({ ...b, age: 1 }, this.terrain, this.tanks, null);
    if ((hit && hit !== 'ground') || b.rolling > 7 || (b.rolling > 0.7 && Math.hypot(b.vx, b.vz) < 1.6)) {
      b.dead = true;
      this.explode(b.x, b.y, b.z, b.weapon, b.owner);
    }
  }

  /** Tunnel toward the nearest rival, leaving a trench, then go off. */
  burrow(b) {
    b.digging += STEP;
    const prey = this.living().filter(k => k !== b.owner && flat(k, b) < 65).sort((a, c) => flat(a, b) - flat(c, b))[0];
    const d = prey ? flat(prey, b) : 0;
    if (!prey || d < 2 || b.digging > 3.2) {
      b.dead = true;
      if (prey && d < 6) b.y = prey.y;
      return this.explode(b.x, b.y, b.z, b.weapon, b.owner);
    }
    b.x += (prey.x - b.x) / d * 24 * STEP; b.z += (prey.z - b.z) / d * 24 * STEP;
    b.y = this.terrain.heightAt(b.x, b.z) - 2;
    if ((b.puffAt = (b.puffAt || 0) + STEP) > 0.06) {
      b.puffAt = 0;
      this.terrain.drill(b.x, b.z, 3, 0.9);
      for (let i = 0; i < 4; i++) this.world.chip(b.x, b.y + 2.5, b.z, 9, 0.25, this.world.theme.soil[i % 2]);
      this.world.shake = Math.max(this.world.shake, 0.4);
    }
  }

  laser(s, d, w, owner) {
    sound.zap();
    this.world.beam(s, d, 300);
    this.world.shake += 0.8;
    const struck = new Set();
    for (let i = 0; i < 300; i++) {
      const x = s.x + d.x * i, y = s.y + d.y * i, z = s.z + d.z * i;
      if (!this.terrain.inside(x, z)) break;
      if (i % 2 === 0 && y < this.terrain.heightAt(x, z)) {
        this.terrain.carve(x, y, z, 2.2);
        this.world.soft(this.world.fire, x, y + 1, z, { vy: 6, size: [2, 1], span: 0.6, colour: ['#ffb070', '#c02a05'], glow: 2 });
      }
      for (const k of this.living()) if (k !== owner && !struck.has(k) && Math.hypot(k.x - x, k.y + 1.6 - y, k.z - z) < w.r) { struck.add(k); this.focus = { x: k.x, y: k.y, z: k.z }; this.hurt(k, w.dmg, owner); }
    }
    this.world.clearScenery(owner.x + d.x * 8, owner.z + d.z * 8, 2);
  }

  explode(x, y, z, w, owner, surface = y) {
    this.world.explosion(x, Math.max(y, surface - 2), z, w.r);
    this.terrain.carve(x, y, z, w.r);
    this.world.clearScenery(x, z, w.r);
    sound.boom(w.r);
    if (this.mode === 'flight') this.focus = { x, y: Math.max(y, 1), z, r: w.r };
    if (w.dmg) for (const k of this.living()) {
      const d = Math.max(0, Math.hypot(k.x - x, k.y + 1.6 - y, k.z - z) - BODY);
      if (d < w.r) this.hurt(k, w.dmg * (1 - (d / w.r) ** 1.4), owner);
    }
  }

  hurt(k, amount, by) {
    if (amount < 0.5 || !k.alive) return;
    if (k.shield > 0) {
      const soak = Math.min(k.shield, amount);
      k.shield -= soak; amount -= soak;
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

  useGear(k, id) {
    const g = GEAR[id];
    if (!(k.stock[id] > 0)) return;
    if (id === 'battery') { if (k.hp >= 100) return; k.hp = Math.min(100, k.hp + 20); }
    else if (g.absorb) { if (k.shield > 0) return; k.shield = g.absorb; k.deflect = !!g.push; }
    else if (id === 'guidance') { if (k.guided) return; k.guided = true; }
    else return;
    k.stock[id]--;
    sound.clank();
  }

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
    k.stock.fuel = Math.max(0, k.stock.fuel - Math.abs(step) * 2);
    if (Math.random() < dt * 18) this.world.soft(this.world.smoke, x - d.x * 3 * go, h + 0.6, z - d.z * 3 * go, { vy: 1.5, size: [1, 3.5], span: 1, colour: [this.world.theme.soil[1]], alpha: 0.35 });
    return true;
  }

  // ---- per frame ----
  update(dt) {
    for (const t of [...this.timers]) if ((t.s -= dt) <= 0) { this.timers.splice(this.timers.indexOf(t), 1); t.done(); }
    this.tween?.(dt);

    this.owed = (this.owed || 0) + dt;
    for (; this.owed >= STEP; this.owed -= STEP) for (const b of [...this.bodies]) if (!b.dead) this.stepBody(b);
    for (const b of this.bodies) {
      if (b.dead) { this.world.removeShell(b.mesh); continue; }
      b.mesh.position.set(b.x, b.y, b.z);
      if (b.rolling !== undefined) b.mesh.rotation.x += dt * 12;
      else this.world.point(b.mesh, b.vx, b.vy, b.vz);
      if (b.digging === undefined) this.world.soft(this.world.smoke, b.x, b.y, b.z, { size: [0.7, 2.6], span: 1.3, colour: ['#e8e4dc', '#b9b5ae'], alpha: 0.34 });
    }
    this.bodies = this.bodies.filter(b => !b.dead);
    if (!this.bodies.includes(this.lead)) this.lead = this.bodies[0] || null;
    this.burn(dt);
    if (this.terrain.moving) this.terrain.slump();
    if (this.mode !== 'title') for (const k of this.living()) this.settle(k, dt);

    if (this.waiting.length) {
      const busy = this.bodies.length || this.flames.length || this.terrain.moving || this.tanks.some(k => k.alive && k.vy);
      const hold = this.focus?.r > 16 ? 3.4 : 1.4;             // let a big cloud climb before moving on
      for (const w of [...this.waiting]) if ((w.still = busy ? 0 : w.still + dt) > hold) {
        this.waiting.splice(this.waiting.indexOf(w), 1);
        if (this.trail?.length) {
          this.active.last = this.trail.slice(-3);
          if (WEAPONS[this.active.weapon].kind === 'tracer') this.world.setDots(this.world.trailDots, this.trail, 5, this.active.colour);
        }
        this.trail = null;
        w.done();
      }
    }
    this.drawAim();
    this.moveCamera(dt);
    this.world.update(dt, this.env.wind);
  }

  burn(dt) {
    const W = this.world;
    for (const f of this.flames) {
      const s = this.terrain.slopeAt(f.x, f.z), drag = 1 - 1.8 * dt;
      f.life += dt;
      f.vx = (f.vx + s.x * 40 * dt) * drag; f.vz = (f.vz + s.z * 40 * dt) * drag;
      f.x += f.vx * dt; f.z += f.vz * dt;
      const y = this.terrain.heightAt(f.x, f.z);
      if (y < 0.2) { f.life = 99; continue; }
      this.terrain.burn(f.x, f.z, 2.6, dt * 0.9);
      if (Math.random() < dt * 26) W.soft(W.fire, f.x + Math.random() - 0.5, y + 0.8, f.z + Math.random() - 0.5, { vy: 4 + Math.random() * 4, rise: 5, size: [3.2, 0.8], span: 0.7, colour: ['#ffa03a', '#c22a08'], glow: 1.1, alpha: 0.5 });
      if (Math.random() < dt * 4) W.soft(W.smoke, f.x, y + 3.5, f.z, { vy: 6, rise: 2, drag: 0.6, size: [2, 9], span: 2.6, colour: ['#1a1512', '#4b443d'], alpha: 0.42 });
      if (Math.random() < dt * 2) W.clearScenery(f.x, f.z, 2.4);
      for (const k of this.living()) if (!k.buried && flat(k, f) < 4.4) { k.heat += dt * 2; k.heatBy = f.owner; }
    }
    if (this.flames.length) { W.flash.position.set(this.flames[0].x, this.terrain.heightAt(this.flames[0].x, this.flames[0].z) + 5, this.flames[0].z); W.flash.intensity = 500 + Math.random() * 300; }
    this.flames = this.flames.filter(f => f.life < f.span);
    for (const k of this.living()) if (k.heat > 10 || (k.heat > 0 && !this.flames.length)) { this.hurt(k, k.heat, k.heatBy); k.heat = 0; }
  }

  /** Tanks ride gently rising ground, get buried by a sudden load, and fall when undermined. */
  settle(k, dt) {
    const h = this.terrain.heightAt(k.x, k.z);
    if (h > k.y + 1.8) { k.buried = true; k.vy = 0; return; }
    k.buried = false;
    if (k.y > h + 0.05) {
      if (!k.vy) k.fallFrom = k.y;
      if (!k.floating && k.stock.chute > 0 && k.fallFrom - h > 6) { k.floating = true; k.stock.chute--; }
      k.vy = k.floating ? 8 : (k.vy || 0) + 36 * dt;
      k.y -= k.vy * dt;
    }
    if (k.y <= h + 0.05) {
      if (k.vy) {
        const fell = k.fallFrom - h;
        if (!k.floating && fell > 5) { this.hurt(k, (fell - 5) * 3, this.active); sound.thud(); }
        k.vy = 0; k.floating = false;
      }
      k.y = h;
    }
  }

  drawAim() {
    const w = this.world, k = this.active, guide = this.options?.guide;
    if (this.mode === 'title') w.trailDots.count = 0;
    if (this.mode !== 'aim' || k?.driver !== 'human' || guide === 'off') { w.aimDots.count = 0; this.aimKey = ''; return; }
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
      if (f) Object.assign(g, { x: f.x, y: f.y + 2 + r * 0.8, z: f.z, yaw: (this.flightYaw ?? 0) + L.yaw, pitch: this.lead ? 0.3 : 0.36, dist: this.lead ? 34 : Math.max(48, r * 5), speed: this.lead ? 7 : 3 });
    }
  }
}
export { HALF };
