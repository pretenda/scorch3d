// Connections for online games. Browsers talk to each other directly (WebRTC); PeerJS and its free
// public server only introduce them, using the game code. That server never sees the game itself.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';         // no vowels, so no words, and nothing that looks like a digit
export const CODE_LENGTH = 5;
export const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), n => LETTERS[n % LETTERS.length]).join('');
export const cleanCode = v => String(v ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
const idFor = code => 'scorch3d-' + code;
const BEAT = 3000, SILENT = 12000;              // how often to say "still here", and how long without it means gone

let loading;
function library() {
  return loading ||= new Promise((done, fail) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/peerjs.min.js', import.meta.url);
    s.onload = done;
    s.onerror = () => { loading = null; fail(new Error('Could not load the online part of the game. Check your connection.')); };
    document.head.append(s);
  });
}
// window.scorchPeer points tests at a local server.
const newPeer = id => { const o = { debug: 0, ...window.scorchPeer }; return id ? new window.Peer(id, o) : new window.Peer(o); };

/** One connection, with a heartbeat: a phone that goes to sleep never says goodbye. */
class Link {
  constructor(conn) {
    this.conn = conn; this.seen = this.beat = Date.now(); this.open = true;
    this.onmessage = this.onclose = () => {};
    conn.on('data', m => { this.seen = Date.now(); if (this.open && m && typeof m === 'object' && m.t !== 'beat') this.onmessage(m); });
    conn.on('close', () => this.close());
    conn.on('error', () => this.close());
    this.timer = setInterval(() => {
      const now = Date.now();
      if (now - this.beat > BEAT * 2) this.seen = Math.max(this.seen, now - SILENT + BEAT * 2);   // it was us who slept: allow time for an answer
      this.beat = now;
      if (now - this.seen > SILENT) this.close(); else this.send({ t: 'beat' });
    }, BEAT);
  }
  send(m) { if (this.open && this.conn.open) try { this.conn.send(m); } catch (e) { console.warn(e); this.close(); } }
  close() {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.timer);
    try { this.conn.close(); } catch { /* already gone */ }
    this.onclose();
  }
  /** Close once what was sent last has had a moment to leave. */
  finish() { setTimeout(() => this.close(), 500); }
}

/** Open a room under a code. `again` keeps trying the same code, which can stay taken for a minute or two after a reload. */
export async function openRoom(onlink, again) {
  await library();
  for (let tries = 0; ; tries++) {
    const code = again || newCode();
    try { return await claim(code, onlink); } catch (e) {
      if (e.type !== 'unavailable-id' || tries > (again ? 24 : 4)) throw e.type ? new Error('Could not reach the matching service. Check your connection and try again.') : e;
      if (again) await new Promise(r => setTimeout(r, 5000));
    }
  }
}
function claim(code, onlink) {
  return new Promise((done, fail) => {
    const peer = newPeer(idFor(code)), links = new Set();
    let up = false, timer;
    const late = setTimeout(() => { peer.destroy(); fail(Object.assign(new Error(), { type: 'slow' })); }, 20000);
    peer.on('open', () => {
      if (up) return;
      up = true;
      clearTimeout(late);
      // Players already connected stay connected without the server, but it has to be there for new ones.
      timer = setInterval(() => { if (peer.disconnected && !peer.destroyed) peer.reconnect(); }, 5000);
      done({ code, close() { clearInterval(timer); links.forEach(l => l.finish()); setTimeout(() => peer.destroy(), 800); } });
    });
    peer.on('connection', conn => conn.on('open', () => {
      const link = new Link(conn);
      links.add(link);
      onlink(link);
    }));
    peer.on('error', e => { if (!up) { clearTimeout(late); peer.destroy(); fail(e); } else console.warn(e); });
  });
}

export async function joinRoom(code) {
  await library();
  return new Promise((done, fail) => {
    const peer = newPeer();
    let up = false;
    const stop = text => { clearTimeout(late); peer.destroy(); fail(new Error(text)); };
    const late = setTimeout(() => stop('Found no way to connect to that game. If one of you is on mobile data or a work network, try the same Wi-Fi.'), 20000);
    peer.on('open', () => {
      if (up) return;
      const conn = peer.connect(idFor(code), { reliable: true });
      conn.on('open', () => {
        up = true;
        clearTimeout(late);
        const link = new Link(conn), close = link.close.bind(link);
        link.close = () => { close(); peer.destroy(); };
        done(link);
      });
    });
    peer.on('error', e => { if (!up) stop(e.type === 'peer-unavailable' ? `No game has the code ${code}. Check it with the host.` : 'Could not reach the matching service. Check your connection and try again.'); });
  });
}
