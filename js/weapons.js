// Everything the armoury sells. `kind` picks the behaviour in game.js.
//
// Names, prices, bundle sizes, blast radii and arms levels are the ones listed in the manual of
// Scorched Earth 1.5. The manual gives no figures for damage, shield strength, warhead counts of
// the tunnelling weapons, or anything it marks "N/A"; values tagged (ours) fill those gaps.

/** Metres per original pixel. Blast radii below are in the original's pixels. */
export const PX = 0.44;
const px = n => n * PX;

// r = blast radius, dmg = damage at the centre (ours), pack = how many one purchase gives.
export const WEAPONS = {
  babymissile:  { name: 'Baby Missile', arms: 0, price: 400, pack: 10, kind: 'blast', r: px(10), dmg: 45, about: 'Standard issue. Never runs out.' },
  missile:      { name: 'Missile', arms: 0, price: 1875, pack: 5, kind: 'blast', r: px(20), dmg: 80, about: 'Twice the reach of the small one, and hits harder.' },
  babynuke:     { name: 'Baby Nuke', arms: 0, price: 10000, pack: 3, kind: 'blast', r: px(40), dmg: 130, about: 'Flattens a hilltop and whoever is on it.' },
  nuke:         { name: 'Nuke', arms: 1, price: 12000, pack: 1, kind: 'blast', r: px(75), dmg: 200, about: 'Check how close you are first.' },
  leapfrog:     { name: 'LeapFrog', arms: 3, price: 10000, pack: 2, kind: 'leap', r: px(30), steps: [px(20), px(25), px(30)], dmg: 80, pierce: true, about: 'Goes off, then leaps on from there twice more. Each leap is half as long and each blast bigger. Gets through shields.' },
  funkybomb:    { name: 'Funky Bomb', arms: 4, price: 7000, pack: 2, kind: 'funky', r: px(80), burst: px(20), bursts: 11, dmg: 50, about: 'A chain of coloured blasts scattered around the impact.' },
  mirv:         { name: 'MIRV', arms: 2, price: 10000, pack: 3, kind: 'mirv', heads: 5, spread: 6, r: px(20), dmg: 80, about: 'Splits into five missiles at the top of its arc. A dud if it lands before that.' },
  deathshead:   { name: "Death's Head", arms: 4, price: 20000, pack: 1, kind: 'mirv', heads: 9, spread: 10, r: px(35), dmg: 120, about: 'Splits into nine big warheads at the top of its arc. A dud if it lands before that.' },
  napalm:       { name: 'Napalm', arms: 2, price: 10000, pack: 10, kind: 'fire', r: 12, dmg: 0, fuel: 170, heat: 1, about: 'Burning liquid that runs downhill and fills hollows. Worst where it is deep.' },
  hotnapalm:    { name: 'Hot Napalm', arms: 4, price: 20000, pack: 2, kind: 'fire', r: 22, dmg: 0, fuel: 640, heat: 1.5, about: 'Nearly four times the fuel, and hotter.' },
  tracer:       { name: 'Tracer', arms: 0, price: 10, pack: 20, kind: 'tracer', r: 0, dmg: 0, about: 'Harmless. Shows where a shot would land.' },
  smoketracer:  { name: 'Smoke Tracer', arms: 1, price: 500, pack: 10, kind: 'tracer', smoke: true, r: 0, dmg: 0, about: 'Harmless. Leaves its path drawn in the air.' },
  babyroller:   { name: 'Baby Roller', arms: 2, price: 5000, pack: 10, kind: 'roll', r: px(10), dmg: 45, about: 'Rolls downhill until it meets a tank or a valley. Rolls off shields.' },
  roller:       { name: 'Roller', arms: 2, price: 6000, pack: 5, kind: 'roll', r: px(20), dmg: 80, about: 'The same, carrying a full missile.' },
  heavyroller:  { name: 'Heavy Roller', arms: 3, price: 6750, pack: 2, kind: 'roll', r: px(45), dmg: 140, about: 'The same, with more in it than a Baby Nuke.' },
  riotcharge:   { name: 'Riot Charge', arms: 2, price: 2000, pack: 10, kind: 'riot', r: px(36), half: 35, dmg: 0, about: 'Blasts away a wedge of earth in front of your turret, and frees your tank. For when you are buried.' },
  riotblast:    { name: 'Riot Blast', arms: 3, price: 5000, pack: 5, kind: 'riot', r: px(60), half: 55, dmg: 0, about: 'A wider, deeper Riot Charge.' },
  riotbomb:     { name: 'Riot Bomb', arms: 3, price: 5000, pack: 5, kind: 'strip', r: px(30), dmg: 0, about: 'Removes a ball of earth where it lands. Does not hurt tanks.' },
  heavyriotbomb:{ name: 'Heavy Riot Bomb', arms: 3, price: 4750, pack: 2, kind: 'strip', r: px(45), dmg: 0, about: 'Removes a bigger ball of earth.' },
  babydigger:   { name: 'Baby Digger', arms: 0, price: 3000, pack: 10, kind: 'dig', r: 0, heads: 3, life: 0.8, dmg: 0, about: 'Tunnels away a little earth. Fizzles if it hits a tank.' },
  digger:       { name: 'Digger', arms: 0, price: 2500, pack: 5, kind: 'dig', r: 0, heads: 5, life: 1.2, dmg: 0, about: 'More tunnels, and longer ones.' },
  heavydigger:  { name: 'Heavy Digger', arms: 1, price: 6750, pack: 2, kind: 'dig', r: 0, heads: 8, life: 1.8, dmg: 0, about: 'Hollows out a hillside.' },
  babysandhog:  { name: 'Baby Sandhog', arms: 0, price: 10000, pack: 10, kind: 'hog', r: 0, heads: 3, reach: 14, dmg: 45, about: 'Tunnels under a nearby tank and goes off beneath its shield.' },
  sandhog:      { name: 'Sandhog', arms: 0, price: 16750, pack: 5, kind: 'hog', r: 0, heads: 5, reach: 20, dmg: 45, about: 'More warheads, and they tunnel further.' },
  heavysandhog: { name: 'Heavy Sandhog', arms: 1, price: 25000, pack: 2, kind: 'hog', r: 0, heads: 8, reach: 28, dmg: 45, about: 'A swarm of them. Keep well away.' },
  dirtclod:     { name: 'Dirt Clod', arms: 0, price: 5000, pack: 10, kind: 'pile', r: px(20), dmg: 0, about: 'Bursts into a ball of earth.' },
  dirtball:     { name: 'Dirt Ball', arms: 0, price: 5000, pack: 5, kind: 'pile', r: px(35), dmg: 0, about: 'A bigger ball of earth. Bury a rival or build a wall.' },
  tonofdirt:    { name: 'Ton of Dirt', arms: 1, price: 6750, pack: 2, kind: 'pile', r: px(70), dmg: 0, about: 'Drops a hill.' },
  liquiddirt:   { name: 'Liquid Dirt', arms: 2, price: 5000, pack: 10, kind: 'mud', r: 18, dmg: 0, about: 'Runs into holes and sets level.' },
  dirtcharge:   { name: 'Dirt Charge', arms: 1, price: 5000, pack: 5, kind: 'wedge', r: 26, half: 32, height: 10, dmg: 0, about: 'Throws a wedge of earth out in front of your turret.' },
  plasma:       { name: 'Plasma Blast', arms: 3, price: 9000, pack: 5, kind: 'plasma', energy: true, r: px(10), full: px(75), dmg: 120, about: 'Radiation in a ring around your own tank. More batteries, wider ring.' },
  laser:        { name: 'Laser', arms: 2, price: 5000, pack: 5, kind: 'laser', energy: true, r: 3, dmg: 20, boost: 10, about: 'Dead straight, through hills, shields and all. More batteries, more damage.' },
};

/** What a dying tank sets off on top of itself, and how often. The odds follow what players of the
 *  original have seen: nuclear blasts and beams most, then funky bombs, napalm and burrowing sparks. */
export const DEATHS = { babynuke: 3, laser: 3, nuke: 2, funkybomb: 2, napalm: 2, digger: 2, missile: 1, dirtball: 1 };
export function deathWeapon(roll) {
  let n = roll * Object.values(DEATHS).reduce((a, b) => a + b);
  return Object.keys(DEATHS).find(id => (n -= DEATHS[id]) < 0);
}

// absorb = damage a shield soaks up before it goes (ours).
export const GEAR = {
  heat:       { name: 'Heat Guidance', arms: 2, price: 10000, pack: 6, guide: true, about: 'Turns straight for any rival the shell passes close to.' },
  ballistic:  { name: 'Ballistic Guidance', arms: 2, price: 10000, pack: 2, guide: true, about: 'Works out heading and power for your angle, wind included. If there is no answer, the power is random.' },
  horz:       { name: 'Horz Guidance', arms: 1, price: 15000, pack: 5, guide: true, about: 'Flies level at your target as soon as the shell is at its height.' },
  vert:       { name: 'Vert Guidance', arms: 1, price: 20000, pack: 5, guide: true, about: 'Drops straight down once the shell is over your target.' },
  lazyboy:    { name: 'Lazy Boy', arms: 3, price: 20000, pack: 2, guide: true, about: 'Click where you want the shot to go, and it flies there over any hills. A tank in the way sets it off early.' },
  parachute:  { name: 'Parachute', arms: 2, price: 10000, pack: 8, about: 'Opens by itself when a fall would do more than 5 damage.' },
  battery:    { name: 'Battery', arms: 2, price: 5000, pack: 10, about: 'Restores 10 health, and with it your top power. Also feeds energy weapons.' },
  mag:        { name: 'Mag Deflector', arms: 2, price: 10000, pack: 2, absorb: 60, push: true, about: 'Pushes shells coming from above upward. Fast ones get through.' },
  shield:     { name: 'Shield', arms: 3, price: 20000, pack: 3, absorb: 100, stop: true, about: 'Soaks up blasts, and stops most direct hits from going off.' },
  force:      { name: 'Force Shield', arms: 3, price: 25000, pack: 3, absorb: 150, bounce: true, about: 'Bounces shells away, and takes more than a Shield.' },
  heavyshield:{ name: 'Heavy Shield', arms: 4, price: 30000, pack: 2, absorb: 220, stop: true, sure: true, about: 'Takes a great deal, and never lets a direct hit slip through.' },
  supermag:   { name: 'Super Mag', arms: 4, price: 40000, pack: 2, absorb: 300, stop: true, sure: true, push: true, laserproof: true, about: 'The strongest. Pushes shells away and stops lasers.' },
  auto:       { name: 'Auto Defense', arms: 3, price: 1500, pack: 1, perRound: true, about: 'Lets you raise a shield before each round starts, for the rest of the match. Priced per round left.' },
  fuel:       { name: 'Fuel Tank', arms: 3, price: 10000, pack: 10, units: 10, about: 'The only way to move. Ten units a tank, more used uphill.' },
  trigger:    { name: 'Contact Trigger', arms: 3, price: 1000, pack: 25, about: 'Shells go off on touch, not after boring into the ground. Sets them off against shields too.' },
};
export const RESALE = 0.6;
export const MOST = 99;                  // the most you can hold of anything
export const PLAIN = 'babymissile';      // the one everybody always has
export const startingStock = () => ({ [PLAIN]: Infinity });

/** Weapons that bore into the ground before going off, unless a Contact Trigger is fitted. */
export const BORES = new Set(['blast', 'leap', 'funky', 'mirv', 'fire', 'strip']);
/** Weapons guidance does nothing for. It is not used up on them. */
export const UNGUIDED = new Set(['mirv', 'riot', 'wedge', 'plasma', 'laser']);

export const isShield = g => !!g?.absorb;
export const priceOf = (item, roundsLeft) => item.price * (item.perRound ? roundsLeft : 1);
export const onSale = (item, options) => item.arms <= (options.arms ?? 4);
export function addStock(stock, id, packs = 1) {
  const item = WEAPONS[id] || GEAR[id], units = item.units || 1;
  stock[id] = Math.min(MOST * units, (stock[id] || 0) + packs * item.pack * units);
}

/** What one press of Buy or Sell would do for this tank. */
export function deal(me, id, options, roundsLeft) {
  const w = WEAPONS[id] || GEAR[id], have = me.stock[id] || 0, unit = w.units || 1, lot = Math.min(have, w.pack * unit), price = priceOf(w, roundsLeft);
  return { have, price, lot, back: Math.round(price * RESALE * lot / (w.pack * unit)),
    canBuy: onSale(w, options) && have < (w.perRound ? 1 : MOST * unit) && me.cash >= price, canSell: lot > 0 && have !== Infinity };
}
export function trade(me, id, buying, options, roundsLeft) {
  if (!Object.hasOwn(WEAPONS, id) && !Object.hasOwn(GEAR, id)) return;
  const d = deal(me, id, options, roundsLeft);
  if (buying && d.canBuy) { me.cash -= d.price; addStock(me.stock, id); }
  if (!buying && d.canSell) { me.cash += d.back; me.stock[id] -= d.lot; }
}
