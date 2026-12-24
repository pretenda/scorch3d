// The ground: a square heightfield that can be carved, piled up and left to slump.
// No rendering in here, so the physics and the computer players can run it anywhere.
import { clamp, headingTo, lerp, makeRng, turnBetween } from './util.js';

export const SIZE = 240;          // world units along one side
export const N = 193;             // samples along one side
export const CELL = SIZE / (N - 1);
export const HALF = SIZE / 2;
export const BEDROCK = 1.6;       // nothing digs below this; the sea is at 0
const MAX_STEP = CELL * 1.7;      // steepest slope loose ground will hold

function noise2(rng) {
  const g = new Float32Array(64 * 64).map(() => rng());
  const at = (x, y) => g[(y & 63) * 64 + (x & 63)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let u = x - xi, v = y - yi;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    return lerp(lerp(at(xi, yi), at(xi + 1, yi), u), lerp(at(xi, yi + 1), at(xi + 1, yi + 1), u), v);
  };
}

const SHAPES = {
  hills: (x, z, n) => 8 + 34 * n(x * 2.6, z * 2.6) + 10 * n(x * 7, z * 7),
  spine: (x, z, n) => {
    const bend = (n(z * 2, 3) - 0.5) * 0.5;
    return 8 + 34 * Math.exp(-(((x - 0.5 - bend) / 0.15) ** 2)) + 16 * n(x * 4, z * 4);
  },
  bowl: (x, z, n) => 7 + 90 * ((x - 0.5) ** 2 + (z - 0.5) ** 2) + 15 * n(x * 5, z * 5),
  mesas: (x, z, n) => {
    const v = n(x * 3.4, z * 3.4) * 4;
    const s = Math.floor(v), f = clamp((v - s - 0.35) / 0.3, 0, 1);
    return 8 + (s + f) * 10 + 5 * n(x * 9, z * 9);
  },
};
export const SHAPE_NAMES = Object.keys(SHAPES);

export class Terrain {
  constructor(seed, shape) {
    this.seed = seed;
    this.shape = shape;
    this.h = new Float32Array(N * N);
    this.orig = new Float32Array(N * N);
    this.scorch = new Float32Array(N * N);
    this.version = 0;               // goes up on every change
    this.dirty = true;
    this.moving = false;
    const rng = makeRng(seed), n = noise2(rng), f = SHAPES[shape];
    const ox = rng() * 20, oz = rng() * 20;
    const shifted = (x, z) => n(x + ox, z + oz);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1), v = j / (N - 1);
        // Fade to the sea floor along a wobbly coastline.
        const d = Math.hypot(u - 0.5, v - 0.5) * 2 + (shifted(u * 5 + 9, v * 5) - 0.5) * 0.24;
        const land = clamp((0.95 - d) / 0.3, 0, 1), m = land * land * (3 - 2 * land);
        this.h[j * N + i] = -9 + m * (f(u, v, shifted) + 9) + (n(u * 40, v * 40) - 0.5) * 0.7 * m;
      }
    for (let k = 0; k < 200 && this.slump(); k++);
    this.moving = false;
    this.orig.set(this.h);
  }

  set dirty(v) { this._dirty = v; if (v) this.version++; }
  get dirty() { return this._dirty; }

  inside(x, z) { return x >= -HALF && x <= HALF && z >= -HALF && z <= HALF; }

  heightAt(x, z) {
    if (!this.inside(x, z)) return -Infinity;
    const fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
    const i = Math.min(N - 2, Math.floor(fx)), j = Math.min(N - 2, Math.floor(fz));
    const u = fx - i, v = fz - j, k = j * N + i, h = this.h;
    return lerp(lerp(h[k], h[k + 1], u), lerp(h[k + N], h[k + N + 1], u), v);
  }

  /** Downhill direction and steepness at a point. */
  slopeAt(x, z) {
    const s = (a, b) => this.heightAt(clamp(a, -HALF, HALF), clamp(b, -HALF, HALF));
    return { x: (s(x - 1.5, z) - s(x + 1.5, z)) / 3, z: (s(x, z - 1.5) - s(x, z + 1.5)) / 3 };
  }

  each(x, z, r, fn) {
    const i0 = clamp(Math.floor((x - r + HALF) / CELL), 0, N - 1), i1 = clamp(Math.ceil((x + r + HALF) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((z - r + HALF) / CELL), 0, N - 1), j1 = clamp(Math.ceil((z + r + HALF) / CELL), 0, N - 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = i * CELL - HALF - x, dz = j * CELL - HALF - z, d2 = dx * dx + dz * dz;
        if (d2 <= r * r) fn(j * N + i, d2);
      }
  }

  /** Remove a ball of ground. Anything above the ball drops into the hole. */
  carve(x, y, z, r, burnt = true) {
    this.each(x, z, r, (k, d2) => {
      const half = Math.sqrt(r * r - d2), bottom = y - half, top = Math.min(y + half, this.h[k]);
      if (top > bottom) this.h[k] = Math.max(Math.min(this.h[k], BEDROCK), this.h[k] - (top - bottom));
    });
    if (burnt) this.each(x, z, r * 1.25, (k, d2) => {
      const heat = 1 - Math.sqrt(d2) / (r * 1.25);
      this.scorch[k] = Math.min(1, this.scorch[k] + heat * 1.3);
    });
    this.dirty = this.moving = true;
  }

  /** Sink a straight shaft. */
  drill(x, z, r, depth) {
    this.each(x, z, r, (k, d2) => {
      this.h[k] = Math.max(Math.min(this.h[k], BEDROCK), this.h[k] - depth * (1 - (d2 / (r * r)) ** 2));
    });
    this.dirty = this.moving = true;
  }

  /** Add a ball of ground. Whatever part hangs in the air drops. */
  ball(x, y, z, r) {
    this.each(x, z, r, (k, d2) => {
      const half = Math.sqrt(r * r - d2), h = this.h[k];
      this.h[k] = h < y - half ? h + half * 2 : Math.max(h, y + half);
      this.scorch[k] *= Math.sqrt(d2) / r;
    });
    this.dirty = this.moving = true;
  }

  /** Throw up a ridge of ground in a wedge around `heading`, starting clear of the middle. */
  wedge(x, z, r, heading, half, height) {
    this.each(x, z, r, (k, d2) => {
      const d = Math.sqrt(d2), off = Math.abs(turnBetween(heading, this.bearing(k, x, z))) / half;
      if (d < 6 || off > 1) return;
      this.h[k] += height * Math.sin(Math.PI * (d - 6) / (r - 6)) * (1 - off * off);
      this.scorch[k] *= 0.3;
    });
    this.dirty = this.moving = true;
  }

  /** Fill everything below `level` near a point, like wet mud finding its own height. */
  fill(x, z, r, level) {
    this.each(x, z, r, k => { if (this.h[k] < level) { this.h[k] = level; this.scorch[k] = 0; } });
    this.dirty = this.moving = true;
  }

  bearing(k, x, z) { return headingTo({ x, z }, { x: (k % N) * CELL - HALF, z: Math.floor(k / N) * CELL - HALF }); }

  /** Shave ground down to `level` in a wedge around `heading`, and free the middle on every side.
   *  `reach` stops it short, for a wedge that is still spreading. */
  clear(x, z, r, level, heading, half, reach = r) {
    this.each(x, z, reach, (k, d2) => {
      const d = Math.sqrt(d2), off = Math.abs(turnBetween(heading, this.bearing(k, x, z))) / half;
      const ramp = level + Math.max(0, d - lerp(r * 0.75, 5, clamp((off - 0.75) / 0.5, 0, 1))) * 1.2;
      if (this.h[k] > ramp) this.h[k] = ramp;
    });
    this.dirty = this.moving = true;
  }

  burn(x, z, r, amount) {
    this.each(x, z, r, k => { this.scorch[k] = Math.min(0.9, this.scorch[k] + amount); });
    this.dirty = true;
  }

  /** One pass of loose ground sliding down slopes that are too steep. True while it still moves. */
  slump() {
    const h = this.h;
    let most = 0;
    const settle = (a, b) => {
      const d = h[a] - h[b], over = Math.abs(d) - MAX_STEP;
      if (over <= 0) return;
      const m = over * 0.25 * Math.sign(d);
      h[a] -= m; h[b] += m;
      if (over > most) most = over;
    };
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        if (i < N - 1) settle(k, k + 1);
        if (j < N - 1) settle(k, k + N);
      }
    this.dirty = true;
    return (this.moving = most > 0.12);
  }

  /** Spread starting positions around the island: dry, and well apart. */
  spawnPoints(count, rng) {
    const out = [], turn = rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      let best = null;
      for (let t = 0; t < 40; t++) {
        const a = turn + ((i + (rng() - 0.5) * 0.7) / count) * Math.PI * 2, r = 26 + rng() * 52;
        const p = { x: Math.cos(a) * r, z: Math.sin(a) * r }, s = this.slopeAt(p.x, p.z);
        const gap = Math.min(40, ...out.map(o => Math.hypot(o.x - p.x, o.z - p.z)));
        p.score = gap - Math.hypot(s.x, s.z) * 14 - (this.heightAt(p.x, p.z) < 3.5 ? 100 : 0);
        if (!best || p.score > best.score) best = p;
      }
      out.push(best);
    }
    return out;
  }
}
