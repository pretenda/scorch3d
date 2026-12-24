// Computer players: solve the shot properly, then miss by an amount that depends on skill.
import { clamp, gauss, headingTo, DEG } from './util.js';
import { forecast, topPower, GRAVITY, MAX_SPEED } from './ballistics.js';
import { WEAPONS, GEAR } from './weapons.js';

export const DRIVERS = {
  human:    { label: 'Person' },
  rookie:   { label: 'Rookie', skill: 0.15 },
  gunner:   { label: 'Gunner', skill: 0.5 },
  marksman: { label: 'Marksman', skill: 0.78 },
  ace:      { label: 'Ace', skill: 0.95 },
};
const ATTACK = ['blast', 'hop', 'cluster', 'mirv', 'fire', 'roll', 'dig', 'burrow'];

/** Find heading/elevation/power that lands on the target, correcting for wind and hills. */
export function solve(me, target, env, terrain, tanks, blast = 7) {
  let best = null;
  const g = GRAVITY * env.gravity, cap = topPower(me);
  for (const elevation of [45, 58, 34, 68, 76]) {
    let ax = target.x, az = target.z;
    for (let i = 0; i < 9; i++) {
      const d = Math.hypot(ax - me.x, az - me.z), e = elevation * DEG;
      const drop = d * Math.tan(e) - (target.y - me.y);
      if (drop <= 0) break;
      const power = Math.sqrt((g * d * d) / (2 * Math.cos(e) ** 2 * drop)) / MAX_SPEED * 1000;
      if (power > cap) break;
      const heading = headingTo(me, { x: ax, z: az });
      const s = forecast(me, heading, elevation, power, env, terrain, tanks);
      const miss = s.hit === target ? 0 : Math.hypot(s.x - target.x, s.z - target.z);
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
  const skill = DRIVERS[me.driver].skill, foes = tanks.filter(k => k.alive && k !== me);
  const dist = k => Math.hypot(k.x - me.x, k.z - me.z);
  const gear = me.hp < 65 && me.stock.battery > 0 ? 'battery'
    : me.shield <= 0 ? ['bigshield', 'deflector', 'shield'].find(g => me.stock[g] > 0) : null;
  if (me.buried) return { gear, weapon: me.stock.clear > 0 ? 'clear' : 'light', heading: me.heading, elevation: 85, power: 300 };

  // Prefer close and weak rivals, with some whim, and tend to stay on the last target.
  const target = foes.map(k => ({ k, s: dist(k) * 0.4 + k.hp * 0.4 + k.shield * 0.3 + Math.random() * 60 - (k === me.grudge ? 35 : 0) }))
    .sort((a, b) => a.s - b.s)[0].k;
  if (me.grudge !== target) { me.grudge = target; me.tries = 0; }

  // Range in with light shells, then spend. Never pick something that would reach back home.
  const special = Object.keys(WEAPONS).filter(w => w !== 'light' && me.stock[w] > 0 && ATTACK.includes(WEAPONS[w].kind) && WEAPONS[w].r + 10 < dist(target));
  let weapon = 'light';
  if (special.length && Math.random() < (me.tries ? 0.7 : 0.2 + skill * 0.4)) weapon = special[Math.floor(Math.random() * special.length)];

  const shot = solve(me, target, env, terrain, tanks, WEAPONS[weapon].r) || { heading: headingTo(me, target), elevation: 50, power: topPower(me) };
  const slop = (1 - skill) * 0.62 ** me.tries + 0.03;
  me.tries++;
  return {
    gear, weapon,
    heading: (shot.heading + gauss() * slop * 11 + 360) % 360,
    elevation: clamp(shot.elevation + gauss() * slop * 5, 5, 90),
    power: clamp(shot.power * (1 + gauss() * slop * 0.13), 80, topPower(me)),
  };
}

/** Spend part of the money and leave the rest to earn interest. */
export function shopFor(me) {
  const goods = [...Object.entries(WEAPONS).filter(([, w]) => w.price && ATTACK.includes(w.kind)),
    ...Object.entries(GEAR).filter(([id]) => id !== 'fuel' && id !== 'guidance'), ['clear', WEAPONS.clear]];
  const keep = me.cash * (0.1 + Math.random() * 0.35);
  for (let i = 0; i < 12; i++) {
    const can = goods.filter(([, w]) => w.price <= me.cash - keep);
    if (!can.length) return;
    const [id, w] = can[Math.floor(Math.random() * can.length)];
    me.cash -= w.price;
    me.stock[id] = (me.stock[id] || 0) + w.pack;
  }
}
