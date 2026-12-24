// Online games. The host's browser runs the match exactly as it does offline and tells the guests
// what happens; guests play each shot from the same seed, then take the host's word for the result.
//
// Host to guest: welcome, no, lobby, shop, pending, round, defend, say, turn, aim, shoot, state, out, won, standings, results, bye
// Guest to host: hello, buy, sell, shopped, raise, gear, aim, fire, bye
import { openRoom, joinRoom } from './net.js';
import { packAim, cleanTank, cleanName, cleanColour } from './wire.js';
import { trade } from './weapons.js';
import { topPower } from './ballistics.js';
import { clamp } from './util.js';

const VERSION = 2;              // raise when the messages change, so old copies of the page are turned away
export const GRACE = 45000;     // how long a match waits for somebody who dropped out before the computer steps in
const AIM_EVERY = 100;
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

export class Host {
  /** `ui` gets crew() when the lobby changes. `saved` = { code, seats } reopens an earlier room. */
  static async open(game, ui, saved) {
    const host = new Host(game, ui);
    host.room = await openRoom(link => host.arrive(link), saved?.code);
    host.code = host.room.code;
    if (saved) {
      host.started = true;
      host.seats = saved.seats.map(s => ({ ...s, link: null, lostAt: Date.now(), stale: true }));
    }
    game.host = host;
    return host;
  }

  constructor(game, ui) {
    Object.assign(this, { game, ui, seats: [], started: false, now: null, asks: new Set(), aimAt: 0, aimKey: '' });
    this.timer = setInterval(() => this.check(), 1000);
  }

  close() {
    clearInterval(this.timer);
    for (const s of this.seats) s.link?.send({ t: 'bye', text: 'The host ended the game.' });
    this.room.close();
    if (this.game.host === this) this.game.host = null;
    this.closed = true;
  }

  // ---- people coming and going ----
  arrive(link) {
    if (this.closed) return link.close();
    const refuse = text => { link.send({ t: 'no', text }); link.finish(); };
    link.onmessage = m => {
      if (m.t !== 'hello') return;
      const name = cleanName(m.name) || 'Guest', token = String(m.token).slice(0, 40);
      if (m.v !== VERSION) return refuse('You and the host have different versions of the game. Both of you should reload the page.');
      let seat = this.seats.find(s => s.token === token) || (this.started && this.seats.find(s => !s.link && sameName(s.name, name)));
      if (!seat) {
        if (this.started) return refuse('That match has already started.');
        const colour = this.ui.freeColour(this.seats);
        if (!colour) return refuse('That game is full.');
        const taken = n => [...this.ui.locals(), ...this.seats].some(p => sameName(p.name, n));
        let own = name;
        for (let i = 2; taken(own); i++) own = `${name.slice(0, 11)} ${i}`;
        seat = { name: own, colour };
        this.seats.push(seat);
      }
      const old = seat.link;
      Object.assign(seat, { token, link, lostAt: null, stale: true });
      if (old) { old.onclose = () => {}; old.send({ t: 'bye', text: 'You joined from somewhere else.' }); old.finish(); }
      link.onmessage = msg => { if (seat.link === link) this.hear(seat, msg); };
      link.onclose = () => { if (seat.link === link) this.lose(seat); };
      link.send({ t: 'welcome', seat: seat.at ?? -1, host: this.ui.locals()[0]?.name || 'the host' });
      if (this.started) this.show(seat); else this.lobby();
    };
  }

  lose(seat, left) {
    seat.link = null; seat.lostAt = left ? 0 : Date.now();
    if (!this.started) { this.seats = this.seats.filter(s => s !== seat); this.lobby(); return; }
    for (const a of [...this.asks]) if (a.seat === seat) {
      if (a.kind === 'defend') a.done('');
      else if (a.kind === 'turn' && !left) this.waitNote(seat);
    }
    this.check();
  }

  waitNote(seat) { this.game.tell(`${seat.name} lost connection. Waiting for them to come back`); }

  kick(seat) { seat.link?.send({ t: 'bye', text: 'The host removed you from the game.' }); seat.link?.finish(); seat.link = null; this.lose(seat, true); }

  lobby() {
    this.ui.crew();
    const tanks = [...this.ui.locals(), ...this.seats].map(({ name, colour, driver }) => ({ name, colour, driver: driver || 'human' }));
    for (const s of this.seats) s.link?.send({ t: 'lobby', tanks });
  }

  /** The tanks for a new match, with everybody who joined on the end. */
  players(locals) {
    this.started = true;
    this.seats = this.seats.filter(s => s.link);
    this.seats.forEach((s, i) => { s.at = locals.length + i; s.link?.send({ t: 'welcome', seat: s.at, host: locals[0]?.name || 'the host' }); });
    return [...locals, ...this.seats.map(s => ({ name: s.name, colour: s.colour, driver: 'human', remote: true }))];
  }

  saved() { return { code: this.code, seats: this.seats.map(({ token, name, colour, at }) => ({ token, name, colour, at })) }; }
  seatOf(k) { return this.seats.find(s => s.at === this.game.tanks.indexOf(k)); }

  // ---- telling guests ----
  /** Something that happens once. Anyone who missed what came before waits for the next stage. */
  emit(m, except) {
    if (['round', 'shoot', 'out', 'won'].includes(m.t)) this.now = null;
    for (const s of this.seats) if (!s.stale && s !== except) s.link?.send(m);
  }
  /** Somewhere the match rests. People can come back in here, so `make` builds the message afresh. */
  stage(make) {
    this.now = make;
    for (const s of this.seats) this.show(s);
  }
  show(seat) {
    if (!this.now || !seat.link) return;
    const m = this.now();
    if (m.t === 'turn' && seat.stale) seat.link.send(this.game.field());
    seat.stale = false;
    seat.link.send(m);
    if (m.t === 'shop') seat.link.send({ t: 'pending', names: this.unready() });
  }

  /** Called every frame: pass on where the current tank is aiming. */
  frame() {
    const g = this.game, k = g.active;
    if (g.mode !== 'aim' || !k || performance.now() - this.aimAt < AIM_EVERY) return;
    const aim = packAim(k), key = g.tanks.indexOf(k) + JSON.stringify(aim);
    if (key === this.aimKey) return;
    this.aimKey = key; this.aimAt = performance.now();
    this.emit({ t: 'aim', k: g.tanks.indexOf(k), aim }, this.seatOf(k));
  }

  // ---- asking guests ----
  ask(kind, k, fallback) {
    const seat = this.seatOf(k);
    return new Promise(done => {
      const a = { kind, k, seat, fallback, done: v => { this.asks.delete(a); done(v); } };
      this.asks.add(a);
      this.check();
      if (kind === 'turn' && !seat.link && this.asks.has(a)) this.waitNote(seat);
    });
  }
  /** Resolves true once they fire, false if the computer should take the turn. */
  decide(k) { this.asks.clear(); return this.ask('turn', k, false); }
  shopped(k) { return this.ask('shop', k).then(() => { k.stocked = true; this.stocked(); }); }
  defend(k) {
    const seat = this.seatOf(k);
    if (!seat.link || seat.stale) return Promise.resolve('');
    const answer = this.ask('defend', k, '');
    seat.link.send({ t: 'defend' });
    return answer;
  }
  check() {
    for (const a of [...this.asks]) if (a.seat.lostAt !== null && Date.now() - a.seat.lostAt > GRACE) a.done(a.fallback);
  }
  /** The host will not wait any longer. */
  skip() { for (const a of [...this.asks]) a.done(a.fallback); }
  waitingFor() { return [...this.asks].map(a => a.seat.name); }

  unready() { return this.game.tanks.filter(k => k.driver === 'human' && !k.stocked).map(k => k.name); }
  stocked() { const names = this.unready(); this.ui.pending(names); this.ui.save(); this.emit({ t: 'pending', names }); }

  hear(seat, m) {
    const g = this.game, k = g.tanks[seat.at], asked = kind => [...this.asks].find(a => a.seat === seat && a.kind === kind);
    if (m.t === 'bye') { const l = seat.link; seat.link = null; l.close(); return this.lose(seat, true); }
    if (!k) return;
    if (m.t === 'buy' || m.t === 'sell') { if (asked('shop')) { trade(k, String(m.id), m.t === 'buy', g.options, g.options.rounds - g.round); this.ui.save(); } } else if (m.t === 'shopped') asked('shop')?.done();
    else if (m.t === 'raise') asked('defend')?.done(String(m.id || ''));
    else if (asked('turn')) {
      if (m.t === 'gear') g.useGear(k, String(m.id));
      if (m.t === 'aim' || m.t === 'fire') this.aimed(k, m.aim, m.t === 'fire');
      if (m.t === 'fire') asked('turn').done(true);
    }
  }

  /** Take over a guest's aim, within the rules. */
  aimed(k, aim, now) {
    const g = this.game, c = cleanTank(aim), to = { heading: c.heading, hull: c.hull, elevation: clamp(c.elevation, -10, 90), x: k.x, z: k.z };
    k.power = clamp(c.power, 50, topPower(k));
    if (k.stock[c.weapon] > 0) k.weapon = c.weapon;
    k.mark = c.mark;
    k.cells = Math.min(Math.floor(c.cells), k.stock.battery || 0);
    if (k.stock.fuel > 0 && !k.buried && g.terrain.heightAt(c.x, c.z) > 1) {
      to.x = c.x; to.z = c.z;
      k.stock.fuel = clamp(+aim?.fuel || 0, 0, k.stock.fuel);
    }
    g.glide = { k, to };
    if (now) { Object.assign(k, to); g.glide = null; if (!k.buried) k.y = g.terrain.heightAt(k.x, k.z); }
  }
}

export class Guest {
  /** `ui` gets lobby(), link(text) and over(text). */
  constructor(game, ui, code, name, token) {
    Object.assign(this, { game, ui, code, name, token, seat: -1, queue: [], epoch: 0, aimAt: 0, aimKey: '', hostName: 'the host' });
  }

  async join() {
    const link = await joinRoom(this.code);
    if (this.closed) return link.close();
    this.link = link; this.game.guest = this;
    this.queue = []; this.busy = false; this.epoch++;
    link.onmessage = m => { this.queue.push(m); this.pump(); };
    link.onclose = () => { if (this.link === link) this.retry(); };
    link.send({ t: 'hello', v: VERSION, name: this.name, token: this.token });
    this.ui.link('');
  }

  /** The line went dead. Keep trying for a while: the host may only have switched apps. */
  async retry() {
    this.link = null; this.game.fireNow = null;
    this.ui.link('Connection lost. Reconnecting…');
    for (const until = Date.now() + 6 * 60000; Date.now() < until && !this.closed;) {
      try { return await this.join(); } catch { await new Promise(r => setTimeout(r, 3000)); }
    }
    this.end('The connection to the host was lost.');
  }

  leave() { this.link?.send({ t: 'bye' }); this.drop(); }
  end(text) { if (!this.closed) { this.drop(); this.ui.over(text); } }
  drop() {
    this.closed = true; this.epoch++;
    const l = this.link; this.link = null; l?.finish();
    if (this.game.guest === this) this.game.guest = null;
    this.ui.link('');
  }

  send(m) { this.link?.send(m); }
  gear(id) { this.aim(true); this.send({ t: 'gear', id }); }

  /** Called every frame: show the others where this player is aiming. */
  frame() { if (performance.now() - this.aimAt > AIM_EVERY) this.aim(); }
  aim(always) {
    const g = this.game;
    if (!g.fireNow || !this.link) return;
    const aim = packAim(g.active), key = JSON.stringify(aim);
    if (key === this.aimKey && !always) return;
    this.aimKey = key; this.aimAt = performance.now();
    this.send({ t: 'aim', aim });
  }

  // Messages wait their turn, so a shot is watched to the end before the next thing happens.
  async pump() {
    if (this.busy) return;
    this.busy = true;
    const epoch = this.epoch;
    while (this.queue.length) {
      try { await this.handle(this.queue.shift()); } catch (e) { console.error(e); }
      if (epoch !== this.epoch) return;         // reconnected or left meanwhile
    }
    this.busy = false;
  }
  /** More than a shot behind (the page was in the background): skip to the result. */
  late() { return this.queue.filter(m => m.t === 'state').length > 1; }

  async handle(m) {
    const g = this.game, ui = this.ui, match = () => { const id = g.match; return () => id === g.match; };
    const watch = () => { g.fireNow = null; };
    switch (m.t) {
      case 'welcome': this.seat = m.seat; this.hostName = cleanName(m.host); break;
      case 'no': case 'bye': this.end(String(m.text)); break;
      case 'lobby': g.reset(); ui.lobby(m.tanks.slice(0, 8).map(k => ({ name: cleanName(k.name), colour: cleanColour(k.colour), driver: k.driver }))); break;
      case 'shop': {
        g.reset(); g.adopt(m);
        const me = g.tanks[this.seat], live = match(), epoch = this.epoch;
        if (me.stocked) ui.hold([]);
        else ui.shop(g, me).then(() => { if (live() && epoch === this.epoch) { me.stocked = true; ui.hold(this.names || []); this.send({ t: 'shopped' }); } });
        break;
      }
      case 'pending': this.names = m.names.map(cleanName); ui.pending(this.names); break;
      case 'round': g.enterRound(m); break;
      case 'defend': ui.defend(g, g.tanks[this.seat]).then(id => this.send({ t: 'raise', id })); break;
      case 'say': ui.say(String(m.text).slice(0, 200)); break;
      case 'turn': {
        g.adopt(m);
        g.env.wind = { x: +m.wind.x || 0, z: +m.wind.z || 0 };
        const k = g.active = g.tanks[m.k];
        g.glide = null; g.mode = 'aim'; g.look.yaw = 0;
        g.tanks.forEach(o => { o.active = o === k; });
        if (g.mine(k)) g.fireNow = () => { const aim = packAim(k); watch(); ui.busy(g, k); this.send({ t: 'fire', aim }); };
        ui.turn(g, k);
        break;
      }
      case 'aim': {
        const k = g.tanks[m.k], c = cleanTank(m.aim);
        g.glide = { k, to: c };
        k.power = c.power; k.shield = c.shield; k.shieldType = c.shieldType; k.hp = c.hp;
        break;
      }
      case 'shoot': {
        watch();
        if (this.late()) break;
        const k = g.tanks[m.k];
        Object.assign(k, cleanTank(m.tank));
        g.glide = null; g.active = k;
        await g.shoot(k, m.seed);
        break;
      }
      case 'out': {
        const out = g.tanks[m.k];
        if (this.late()) { out.alive = false; break; }
        await g.demolish(out, g.tanks[m.by], m.seed, match());
        break;
      }
      case 'state': g.settleTo(m); break;
      case 'won': g.focus = g.tanks[m.k] || g.focus; g.mode = 'watch'; if (g.tanks[m.k]) ui.cheer(); break;
      case 'standings': g.mode = 'title'; g.adopt(m); ui.standings(); break;
      case 'results': g.mode = 'title'; g.adopt(m); ui.results(); break;
    }
  }
}
