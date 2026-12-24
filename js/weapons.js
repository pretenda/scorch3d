// Everything the armoury sells. `kind` picks the behaviour in game.js.
// r = blast radius, dmg = damage at the centre, pack = how many one purchase gives.
export const WEAPONS = {
  light:    { name: 'Light shell', kind: 'blast', r: 7, dmg: 45, price: 0, pack: Infinity, about: 'Standard issue. Never runs out.' },
  shell:    { name: 'Heavy shell', kind: 'blast', r: 11, dmg: 75, price: 1800, pack: 5, about: 'A bigger bang for a fair price.' },
  tacnuke:  { name: 'Tactical nuke', kind: 'blast', r: 20, dmg: 120, price: 9000, pack: 2, about: 'Flattens a hilltop and whoever is on it.' },
  nuke:     { name: 'Strategic nuke', kind: 'blast', r: 33, dmg: 190, price: 14000, pack: 1, about: 'Check how close you are first.' },
  hopper:   { name: 'Hopper', kind: 'hop', r: 8, dmg: 48, price: 5000, pack: 2, about: 'Explodes, bounces on, and does it twice more.' },
  cluster:  { name: 'Cluster bomb', kind: 'cluster', r: 6.5, dmg: 36, price: 6000, pack: 2, about: 'Throws eight bomblets in all directions.' },
  mirv:     { name: 'MIRV', kind: 'mirv', r: 9, dmg: 55, price: 8500, pack: 2, about: 'Splits into five warheads at the top of its arc.' },
  heavymirv:{ name: 'Heavy MIRV', kind: 'mirv', r: 18, dmg: 100, price: 18000, pack: 1, about: 'Five tactical warheads. Nobody comes out well.' },
  napalm:   { name: 'Napalm', kind: 'fire', r: 5, dmg: 0, drops: 18, price: 7000, pack: 3, about: 'Burning fuel that runs downhill and pools.' },
  hotnapalm:{ name: 'Heavy napalm', kind: 'fire', r: 6, dmg: 0, drops: 38, price: 13000, pack: 2, about: 'Twice the fuel, twice the fire.' },
  roller:   { name: 'Roller', kind: 'roll', r: 8, dmg: 55, price: 4000, pack: 4, about: 'Rolls downhill until it meets a tank or stops.' },
  bigroller:{ name: 'Heavy roller', kind: 'roll', r: 15, dmg: 95, price: 7500, pack: 2, about: 'The same idea with a lot more in it.' },
  digger:   { name: 'Digger', kind: 'dig', r: 5, dmg: 25, depth: 15, price: 2500, pack: 4, about: 'Sinks a shaft. The fall does the damage.' },
  bigdigger:{ name: 'Heavy digger', kind: 'dig', r: 9, dmg: 35, depth: 28, price: 5500, pack: 2, about: 'A shaft wide enough to lose a tank in.' },
  burrower: { name: 'Burrower', kind: 'burrow', r: 9, dmg: 65, price: 9500, pack: 2, about: 'Digs in, then tunnels to the nearest tank.' },
  clear:    { name: 'Clearing charge', kind: 'clear', r: 14, dmg: 0, price: 1500, pack: 3, about: 'Blows the earth off your own tank. For when you are buried.' },
  clearbomb:{ name: 'Clearing bomb', kind: 'strip', r: 16, dmg: 0, price: 3500, pack: 3, about: 'Removes a hill without hurting anyone directly.' },
  dirt:     { name: 'Dirt shell', kind: 'pile', r: 13, height: 12, dmg: 0, price: 2500, pack: 4, about: 'Drops a mound. Bury a rival or build a wall.' },
  bigdirt:  { name: 'Dirt bomb', kind: 'pile', r: 24, height: 22, dmg: 0, price: 5500, pack: 2, about: 'Drops a hill.' },
  mud:      { name: 'Mudslide', kind: 'mud', r: 22, dmg: 0, price: 4500, pack: 2, about: 'Fills the low ground until it is level.' },
  laser:    { name: 'Laser', kind: 'laser', r: 3, dmg: 80, price: 9000, pack: 2, about: 'Dead straight, through hills and all. Ignores wind.' },
  tracer:   { name: 'Tracer', kind: 'tracer', r: 0, dmg: 0, price: 200, pack: 10, about: 'Harmless. Leaves its whole path hanging in the air.' },
};

export const GEAR = {
  battery:  { name: 'Repair kit', price: 3000, pack: 3, use: true, about: 'Restores 20 health, and with it your top power.' },
  chute:    { name: 'Parachute', price: 2500, pack: 3, about: 'Opens by itself on a long fall.' },
  shield:   { name: 'Shield', price: 6000, pack: 1, use: true, absorb: 80, about: 'Soaks up 80 damage.' },
  bigshield:{ name: 'Heavy shield', price: 12000, pack: 1, use: true, absorb: 180, about: 'Soaks up 180 damage.' },
  deflector:{ name: 'Deflector', price: 9000, pack: 1, use: true, absorb: 60, push: true, about: 'Shoves incoming shells aside, and soaks up 60.' },
  guidance: { name: 'Homing guidance', price: 8000, pack: 2, use: true, about: 'Your next shell bends toward the tank you point at.' },
  fuel:     { name: 'Fuel tank', price: 5000, pack: 1, units: 100, about: 'The only way to move. One tank drives about 50 metres.' },
};
export const RESALE = 0.6;
export const startingStock = () => ({ light: Infinity, tracer: 3, clear: 1, chute: 1 });
