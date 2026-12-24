// All sound is synthesised, so there are no audio files to load.
let ctx, out, noise;
export const sound = {
  muted: false,
  start() {
    if (ctx) { ctx.resume(); return; }
    try {
      ctx = new AudioContext();
      out = ctx.createDynamicsCompressor();
      out.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch { ctx = null; }
  },
  tone(from, to, time, vol = 0.2, type = 'sine') {
    if (!ctx || this.muted) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + time);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + time);
  },
  hiss(cut, end, time, vol) {
    if (!ctx || this.muted) return;
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; s.loop = true;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cut, t);
    f.frequency.exponentialRampToValueAtTime(end, t + time);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random()); s.stop(t + time);
  },
  fire() { this.tone(210, 45, 0.28, 0.5); this.hiss(2400, 200, 0.2, 0.3); },
  boom(r) { const k = r / 10; this.hiss(1800 / k, 50, 0.6 + k * 0.6, 0.7); this.tone(110 / k, 24, 0.5 + k * 0.5, 0.7); },
  splash() { this.hiss(1400, 300, 0.7, 0.35); },
  zap() { this.tone(1500, 90, 0.7, 0.25, 'sawtooth'); this.hiss(6000, 400, 0.5, 0.2); },
  thud() { this.tone(130, 50, 0.16, 0.35); this.hiss(500, 90, 0.2, 0.2); },
  tick() { this.tone(900, 700, 0.03, 0.05, 'triangle'); },
  clank() { this.tone(640, 380, 0.22, 0.14, 'square'); this.tone(957, 610, 0.3, 0.1, 'triangle'); },
  win() { [392, 494, 587, 784].forEach((f, i) => setTimeout(() => this.tone(f, f, 0.35, 0.18, 'triangle'), i * 120)); },
};
