// Burning liquid lying on the ground: napalm. It runs downhill, fills hollows and burns away from the top.
// No rendering in here. It has to come out the same on every screen in an online game, so no chance either.
import { N, CELL, HALF } from './terrain.js';
import { clamp } from './util.js';

const FILM = 0.22;                       // metres of it that cling to a slope instead of running on
const LEAST = 0.02;                      // thinner than this has burnt out
const LONGEST = 16;                      // seconds

export class Fuel {
  constructor(terrain, owner, heat) {
    this.terrain = terrain; this.owner = owner; this.heat = heat;
    this.d = new Float32Array(N * N);    // depth at each ground sample
    this.box = null;                     // the part of the grid it has reached: i0, i1, j0, j1
    this.age = 0; this.flip = false;
    this.wet = [];                       // samples still covered, refreshed every step
  }

  /** Drop `volume` cubic metres in a heap. */
  pour(x, z, r, volume) {
    const at = [];
    this.terrain.each(x, z, r, (k, d2) => at.push([k, 1.2 - d2 / (r * r)]));
    const sum = at.reduce((s, a) => s + a[1], 0);
    for (const [k, w] of at) { this.d[k] += volume * w / sum / (CELL * CELL); this.reach(k % N, Math.floor(k / N)); }
  }

  reach(i, j) {
    const b = this.box || (this.box = { i0: i, i1: i, j0: j, j1: j });
    b.i0 = Math.max(0, Math.min(b.i0, i - 1)); b.i1 = Math.min(N - 1, Math.max(b.i1, i + 1));
    b.j0 = Math.max(0, Math.min(b.j0, j - 1)); b.j1 = Math.min(N - 1, Math.max(b.j1, j + 1));
  }

  /** One step. False once it has all burnt. */
  step(dt) {
    const { d, terrain: { h, scorch } } = this;
    this.age += dt;
    if (!this.box || this.age > LONGEST) return false;
    // Level it out between neighbours, sweeping the other way each time so it favours no direction.
    const run = (a, b) => {
      const gap = h[a] + d[a] - h[b] - d[b], from = gap > 0 ? a : b, spare = d[from] - FILM;
      if (spare <= 0) return;
      const m = Math.min(spare * 0.25, Math.abs(gap) * 0.2);
      d[from] -= m; d[from === a ? b : a] += m;
    };
    const { i0, i1, j0, j1 } = this.box;
    this.flip = !this.flip;
    for (let n = 0, all = (i1 - i0 + 1) * (j1 - j0 + 1); n < all; n++) {
      const m = this.flip ? n : all - 1 - n, w = i1 - i0 + 1, i = i0 + m % w, j = j0 + Math.floor(m / w), k = j * N + i;
      if (i < i1) run(k, k + 1);
      if (j < j1) run(k, k + N);
    }
    // Burn. Deep pools go faster but last longer.
    const lit = Math.min(1, this.age / 2) + Math.max(0, this.age - 5) * 0.6;      // and hurry the last of it along
    this.wet = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * N + i;
      if (!d[k]) continue;
      d[k] -= (0.035 + 0.13 * d[k]) * lit * dt;
      if (d[k] < LEAST || h[k] < 0.2) { d[k] = 0; continue; }       // burnt out, or lost in the sea
      this.reach(i, j);
      scorch[k] = Math.max(scorch[k], Math.min(0.9, scorch[k] + dt * Math.min(0.9, d[k] * 2.5)));
      this.wet.push(k);
    }
    this.terrain.dirty = true;
    return this.wet.length > 0;
  }

  /** The deepest it lies within `r` metres of a point. */
  depthNear(x, z, r) {
    let most = 0;
    this.terrain.each(x, z, r, k => { most = Math.max(most, this.d[k]); });
    return most;
  }

  /** Damage a second to a tank standing in it. */
  burnAt(k) {
    const deep = this.depthNear(k.x, k.z, 3.4);
    return deep ? this.heat * (9 + 16 * clamp(deep, 0, 2)) : 0;
  }
}
export const spot = k => ({ x: (k % N) * CELL - HALF, z: Math.floor(k / N) * CELL - HALF });
