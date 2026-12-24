export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const DEG = Math.PI / 180;

/** Small seeded random generator, so a map can be rebuilt from its seed. */
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(rng = Math.random) {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

/** Compass heading (degrees, 0 = north / -z, 90 = east / +x) and elevation to a unit vector. */
export function direction(heading, elevation) {
  const h = heading * DEG, e = elevation * DEG;
  return { x: Math.sin(h) * Math.cos(e), y: Math.sin(e), z: -Math.cos(h) * Math.cos(e) };
}

export const headingTo = (from, to) =>
  (Math.atan2(to.x - from.x, -(to.z - from.z)) / DEG + 360) % 360;

/** Shortest signed turn from a to b, in degrees. */
export const turnBetween = (a, b) => ((b - a + 540) % 360) - 180;
