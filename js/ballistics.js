// Shell flight. The game and the computer players use the same step, so what they plan is what flies.
import { direction } from './util.js';
import { SIZE } from './terrain.js';

export const GRAVITY = 32;
export const MAX_SPEED = 112;     // at power 1000
export const STEP = 1 / 90;
export const BODY = 2.4;          // radius of a tank
export const DOME = 4.6;          // radius of a raised shield

/** Power is capped by health: a battered tank cannot shoot as far. */
export const topPower = k => Math.max(100, Math.round(k.hp) * 10);

export function launch(k, heading = k.heading, elevation = k.elevation, power = k.power) {
  const d = direction(heading, elevation), v = (power / 1000) * MAX_SPEED;
  return { x: k.x + d.x * 5, y: k.y + 2.3 + d.y * 5, z: k.z + d.z * 5, vx: d.x * v, vy: d.y * v, vz: d.z * v, age: 0 };
}

export function stepShell(s, env) {
  s.vx += env.wind.x * STEP; s.vz += env.wind.z * STEP; s.vy -= GRAVITY * env.gravity * STEP;
  s.x += s.vx * STEP; s.y += s.vy * STEP; s.z += s.vz * STEP;
  s.age += STEP;
}

/** What a shell is touching: 'ground', 'water', a tank, 'gone' or null. */
export function contact(s, terrain, tanks, owner) {
  for (const k of tanks) {
    if (!k.alive || ((k === owner || k === s.skip) && s.age < 0.5)) continue;
    const r = k.shield > 0 && k !== owner ? DOME : BODY + 0.5;     // your own shield lets your own shells through
    if ((s.x - k.x) ** 2 + (s.y - k.y - 1.6) ** 2 + (s.z - k.z) ** 2 < r * r) return k;
  }
  const h = terrain.heightAt(s.x, s.z);
  if (s.y <= h && h > 0) return 'ground';
  if (s.y <= 0) return Math.abs(s.x) > SIZE * 2 || Math.abs(s.z) > SIZE * 2 ? 'gone' : 'water';
  return null;
}

/** Fly a shot without showing it. Returns where it ends up. */
export function forecast(k, heading, elevation, power, env, terrain, tanks, { until = 16, trace } = {}) {
  const s = launch(k, heading, elevation, power);
  let hit = null;
  while (s.age < until && !(hit = contact(s, terrain, tanks, k))) {
    if (trace) trace.push(s.x, s.y, s.z);
    stepShell(s, env);
  }
  s.hit = hit;
  return s;
}
