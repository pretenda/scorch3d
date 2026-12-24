// Computer players: solve the shot properly, then miss by an amount that depends on skill.
import { clamp, gauss, headingTo, DEG } from './util.js';
import { forecast, topPower, BODY, GRAVITY, MAX_SPEED } from './ballistics.js';
import { WEAPONS, GEAR, PLAIN, addStock, isShield, onSale } from './weapons.js';

export const DRIVERS = {
  human:    { label: 'Person' },
  rookie:   { label: 'Rookie', skill: 0.15 },
  gunner:   { label: 'Gunner', skill: 0.5 },
  marksman: { label: 'Marksman', skill: 0.78 },
  ace:      { label: 'Ace', skill: 0.95 },
};
const ATTACK = ['blast', 'leap', 'funky', 'mirv', 'fire', 'roll', 'hog', 'laser', 'plasma'];

/** Find heading/elevation/power that lands on the target, correcting for wind and hills. */
export function solve(me, target, env, terrain, tanks, blast = 7, angles = [45, 58, 34, 68, 76]) {
  let best = null;
  const g = GRAVITY * env.gravity, cap = topPower(me);
  for (const elevation of angles) {
    let ax = target.x, az = target.z;
    for (let i = 0; i < 9; i++) {
      const d = Math.hypot(ax - me.x, az - me.z), e = elevation * DEG;
      const drop = d * Math.tan(e) - (target.y - me.y);
      if (drop <= 0) break;
      const power = Math.sqrt((g * d * d) / (2 * Math.cos(e) ** 2 * drop)) / MAX_SPEED * 1000;
      if (power > cap) break;
      const heading = headingTo(me, { x: ax, z: az });
      const s = forecast(me, heading, elevation, power, env, terrain, tanks);
      const miss = s.hit && s.hit === (target.tank || target) ? 0 : Math.hypot(s.x - target.x, s.z - target.z);
      const safe = Math.hypot(s.x - me.x, s.y - me.y, s.z - me.z) > blast + 3;
      const score = miss + (safe ? 0 : 60);
      if (!best || score < best.score) best = { heading, elevation, power, miss, score };
      if (miss < 1.2) break;
      ax += (target.x - s.x) * 0.9; az += (target.z - s.z) * 0.9;
    }
    if (best && best.score < 2) break;
  }
  return best;
}

export function planTurn(me, tanks, env, terrain) {
  const skill = DRIVERS[me.driver].skill ?? DRIVERS.gunner.skill, foes = tanks.filter(k => k.alive && k !== me);
  const dist = k => Math.hypot(k.x - me.x, k.z - me.z);
  const gear = Array(Math.min(me.stock.battery || 0, me.hp < 65 ? Math.floor((100 - me.hp) / 10) : 0)).fill('battery');
  const cover = me.shield <= 0 && Object.keys(GEAR).filter(g => isShield(GEAR[g]) && me.stock[g] > 0).pop();
  if (cover) gear.push(cover);
  if (me.buried) {
    const riot = ['riotcharge', 'riotblast'].find(w => me.stock[w] > 0), deep = terrain.heightAt(me.x, me.z) - me.y > 5;
    // With the muzzle still in the open, carry on as usual. Otherwise blast a way out.
    if (riot || deep) return { gear, weapon: riot || PLAIN, heading: me.heading, elevation: 45, power: 500 };
  }

  // Prefer close and weak rivals, with some whim, and tend to stay on the last target.
  const target = foes.map(k => ({ k, s: dist(k) * 0.4 + k.hp * 0.4 + k.shield * 0.3 + Math.random() * 60 - (k === me.grudge ? 35 : 0) }))
    .sort((a, b) => a.s - b.s)[0].k;
  if (me.grudge !== target) { me.grudge = target; me.tries = 0; }

  // Range in with the free missiles, then spend. Never pick something that would reach back home.
  const far = dist(target), cells = Math.max(0, Math.min(9, (me.stock.battery || 0) - gear.filter(g => g === 'battery').length));
  const fits = w => w.kind === 'plasma' ? cells > 1 && far < w.r + (w.full - w.r) * cells / 9
    : w.kind === 'laser' ? cells > 1 : Math.max(w.r, w.reach || 0) + 10 < far;
  const special = Object.keys(WEAPONS).filter(w => w !== PLAIN && me.stock[w] > 0 && ATTACK.includes(WEAPONS[w].kind) && fits(WEAPONS[w]));
  let weapon = PLAIN;
  if (special.length && Math.random() < (me.tries ? 0.7 : 0.2 + skill * 0.4)) weapon = special[Math.floor(Math.random() * special.length)];
  const w = WEAPONS[weapon];

  // Most shields swallow a direct hit, so land a big enough blast beside one instead.
  let aim = target;
  if (GEAR[target.shieldType]?.stop && target.shield > 0 && !w.pierce && w.r > 7) {
    const f = 6.5 / (far || 1), x = target.x + (me.x - target.x) * f, z = target.z + (me.z - target.z) * f;
    aim = { x, z, y: terrain.heightAt(x, z), tank: null };
  }
  const shot = w.energy
    ? { heading: headingTo(me, target), elevation: Math.atan2(target.y - me.y - BODY / 3, far) / DEG, power: topPower(me) }
    : solve(me, aim, env, terrain, tanks, w.r) || { heading: headingTo(me, target), elevation: 50, power: topPower(me) };
  const slop = (1 - skill) * 0.62 ** me.tries + 0.03;
  me.tries++;
  return {
    gear, weapon, cells: w.energy ? Math.min(5, cells) : 0,
    heading: (shot.heading + gauss() * slop * 11 + 360) % 360,
    elevation: clamp(shot.elevation + gauss() * slop * 5, w.energy ? -30 : 5, 90),
    power: clamp(shot.power * (1 + gauss() * slop * 0.13), 80, topPower(me)),
  };
}

/** Spend part of the money and leave the rest to earn interest. */
export function shopFor(me, options) {
  const extras = ['parachute', 'battery', 'riotcharge', ...Object.keys(GEAR).filter(id => isShield(GEAR[id]))];
  const goods = [...Object.entries(WEAPONS).filter(([id, w]) => id !== PLAIN && ATTACK.includes(w.kind)), ...extras.map(id => [id, WEAPONS[id] || GEAR[id]])]
    .filter(([, w]) => onSale(w, options));
  const keep = me.cash * (0.1 + Math.random() * 0.35);
  for (let i = 0; i < 12; i++) {
    const can = goods.filter(([id, w]) => w.price <= me.cash - keep && (me.stock[id] || 0) < 20);
    if (!can.length) return;
    const [id, w] = can[Math.floor(Math.random() * can.length)];
    me.cash -= w.price;
    addStock(me.stock, id);
  }
}
