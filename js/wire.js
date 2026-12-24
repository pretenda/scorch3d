// What travels between players in an online game. Everything that arrives is checked here first:
// it comes from another person's browser, and some of it ends up in the page.
import { WEAPONS, GEAR, PLAIN } from './weapons.js';
import { DRIVERS } from './ai.js';
import { clamp } from './util.js';

const own = (o, k) => (typeof k === 'string' && Object.hasOwn(o, k) ? k : null);
const num = (v, low = -1e9, high = 1e9) => (Number.isFinite(v) ? clamp(v, low, high) : 0);
export const cleanName = v => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 14);
export const cleanColour = v => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#8a8f96');

const LIMITS = {
  cash: [0], wins: [0], kills: [0], dealt: [0], earned: [], interest: [0],
  x: [-120, 120], y: [-50, 300], z: [-120, 120], hp: [0, 100], shield: [0, 1000], cells: [0, 9],
  heading: [0, 360], hull: [0, 360], elevation: [-30, 90], power: [50, 1000],
};
const FLAGS = ['alive', 'trigger', 'packed', 'buried', 'active', 'stocked', 'remote'];
const WORDS = ['name', 'driver', 'colour', 'weapon', 'shieldType', 'guide', 'mark', 'last'];

export function packTank(k) {
  const out = { stock: { ...k.stock, [PLAIN]: 1 } };
  for (const f of [...Object.keys(LIMITS), ...FLAGS, ...WORDS]) out[f] = k[f] ?? null;
  return out;
}

const cleanMark = m => (Number.isFinite(m?.x) && Number.isFinite(m?.z) ? { x: num(m.x, -120, 120), z: num(m.z, -120, 120) } : null);

export function cleanTank(raw) {
  const k = { stock: {} };
  for (const [f, lim] of Object.entries(LIMITS)) k[f] = num(raw?.[f], ...lim);
  for (const f of FLAGS) k[f] = !!raw?.[f];
  k.name = cleanName(raw?.name) || 'Tank'; k.driver = own(DRIVERS, raw?.driver) || 'gunner'; k.colour = cleanColour(raw?.colour);
  k.weapon = own(WEAPONS, raw?.weapon) || PLAIN; k.shieldType = own(GEAR, raw?.shieldType); k.guide = own(GEAR, raw?.guide);
  k.mark = cleanMark(raw?.mark);
  k.last = Array.isArray(raw?.last) && raw.last.length === 3 ? raw.last.map(v => num(v)) : null;
  for (const id of [...Object.keys(WEAPONS), ...Object.keys(GEAR)]) if (raw?.stock?.[id] > 0) k.stock[id] = num(raw.stock[id], 0, 1000);
  k.stock[PLAIN] = Infinity;
  return k;
}

export function cleanOptions(o) {
  return { rounds: num(o?.rounds, 1, 100), cash: num(o?.cash, 0), interest: num(o?.interest, 0, 1), wind: num(o?.wind, 0, 50), gravity: num(o?.gravity, 0.1, 5),
    arms: num(o?.arms, 0, 4), guide: ['off', 'short', 'full'].includes(o?.guide) ? o.guide : 'short' };
}

/** Where somebody is aiming. Sent many times a turn, so only what changes. */
export const packAim = k => ({ heading: k.heading, hull: k.hull, elevation: k.elevation, power: k.power, x: k.x, z: k.z, weapon: k.weapon, cells: k.cells, fuel: k.stock.fuel || 0,
  hp: k.hp, shield: k.shield, shieldType: k.shieldType, mark: k.mark || null });

// ---- the ground ----
// Heights go as whole steps of 1/128 m and scorching as 0 to 255. Both sides keep the last copy they
// agreed on (`base`), so after a shot only the samples that changed are sent.
const FINE = 128;
const quantise = t => ({
  h: Int16Array.from(t.h, v => clamp(Math.round(v * FINE), -32768, 32767)),
  s: Uint8Array.from(t.scorch, v => Math.round(clamp(v, 0, 1) * 255)),
});
export function snapGround(t) {
  t.base = quantise(t);
  settle(t);
}
function settle(t) {
  for (let i = 0; i < t.h.length; i++) { t.h[i] = t.base.h[i] / FINE; t.scorch[i] = t.base.s[i] / 255; }
  t.moving = false; t.dirty = true;
}
export function wholeGround(t) {
  return { h: t.base.h.slice().buffer, s: t.base.s.slice().buffer };
}
export function diffGround(t) {
  const now = quantise(t), at = [];
  for (let i = 0; i < now.h.length; i++) if (now.h[i] !== t.base.h[i] || now.s[i] !== t.base.s[i]) at.push(i);
  t.base = now;
  settle(t);
  return { at: Uint16Array.from(at).buffer, h: Int16Array.from(at, i => now.h[i]).buffer, s: Uint8Array.from(at, i => now.s[i]).buffer };
}
// Buffers can arrive as views at odd offsets, which 16-bit arrays cannot sit on, so copy.
const bytes = b => (ArrayBuffer.isView(b) ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b);
export function applyGround(t, g) {
  const h = new Int16Array(bytes(g.h)), s = new Uint8Array(bytes(g.s)), at = g.at && new Uint16Array(bytes(g.at));
  t.base = t.base || quantise(t);
  for (let i = 0; i < h.length; i++) { const k = at ? at[i] : i; if (k < t.h.length) { t.base.h[k] = h[i]; t.base.s[k] = s[i]; } }
  settle(t);
}
