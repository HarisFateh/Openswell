/* Openswell sound. Everything is synthesised, there are no audio files.
 * Bubbles ring at the Minnaert frequency, f = 3.26 / R (R in metres), which is
 * what gives a real splash its watery "plop".
 */
(function () {
  'use strict';

  class SeaAudio {
    constructor() { this.ctx = null; this.volume = 0.7; this.lastWash = 0; }

    // Browsers only allow sound after a tap or key press, so call this from one.
    start() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = 0;
      const limit = c.createDynamicsCompressor();
      limit.threshold.value = -12; limit.ratio.value = 8;
      this.master.connect(limit).connect(c.destination);
      this.setVolume(this.volume);

      const len = c.sampleRate * 7;
      this.noise = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = this.noise.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      this.rumble = this.layer('lowpass', 260, 0.5, 0.63);
      this.wash = this.layer('bandpass', 700, 0.5, 1);
      this.hiss = this.layer('bandpass', 3600, 0.6, 1.13);
      this.gust = this.layer('bandpass', 420, 1.6, 0.81);
      this.surf = this.layer('lowpass', 900, 0.4, 0.92);      // breakers
      this.fizz = this.layer('bandpass', 5600, 0.45, 1.21);   // thin water and bursting foam
      c.resume();
    }

    layer(type, freq, q, rate) {
      const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = this.noise; src.loop = true; src.playbackRate.value = rate;
      f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start(0, Math.random() * 5);
      return { f, g };
    }

    setVolume(v) {
      this.volume = v;
      if (this.ctx) this.master.gain.setTargetAtTime(v * v * 2.6, this.ctx.currentTime, 0.05);
    }
    suspend() { if (this.ctx) this.ctx.suspend(); }
    resume() { if (this.ctx) this.ctx.resume(); }

    // s: { Hs, wind, foam (0..1), lift (-1..1, wave height at the viewer), t }
    ambience(s) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime, set = (a, v) => a.setTargetAtTime(v, now, 0.25);
      const size = Math.min(1, s.Hs / 5), breathe = 0.65 + 0.35 * s.lift;
      set(this.rumble.g.gain, (0.04 + 0.5 * size) * breathe);
      set(this.rumble.f.frequency, 160 + 260 * size);
      set(this.wash.g.gain, (0.012 + 0.10 * Math.sqrt(size)) * breathe);
      set(this.wash.f.frequency, 500 + 500 * s.lift * 0.5 + 300 * size);
      set(this.hiss.g.gain, 0.004 + 0.09 * Math.min(1, s.foam) * breathe);
      const sh = s.shore, sf = sh ? Math.min(1, s.surf / 16) : 0, sw = sh ? Math.min(1, s.swash / 9) : 0;
      const quick = (a, v) => a.setTargetAtTime(v, now, 0.12);
      quick(this.surf.g.gain, sh ? 0.02 + 0.55 * sf : 0); quick(this.surf.f.frequency, 380 + 1500 * sf);
      quick(this.fizz.g.gain, sh ? 0.003 + 0.13 * sw + 0.05 * sf : 0); quick(this.fizz.f.frequency, 4200 + 2600 * sw);
      if (sh) { set(this.rumble.g.gain, 0.05 + 0.12 * size); set(this.wash.g.gain, 0.015); }
      const gust = 0.6 + 0.25 * Math.sin(s.t * 0.7) + 0.15 * Math.sin(s.t * 1.9 + 1);
      set(this.gust.g.gain, 0.22 * Math.min(1, s.wind / 25) ** 2 * gust);
      set(this.gust.f.frequency, 260 + 14 * s.wind + 120 * gust);
    }

    out(pan, gain) {
      const c = this.ctx, g = c.createGain(); g.gain.value = gain;
      if (c.createStereoPanner) {
        const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
        g.connect(p).connect(this.master);
      } else g.connect(this.master);
      return g;
    }

    burst(dest, t, dur, f0, f1, q, peak, attack) {
      const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.noise; f.type = 'bandpass'; f.Q.value = q;
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(dest); s.start(t, Math.random() * 5, dur + 0.05);
    }

    bubble(dest, t, radius, peak) {
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      const f = 3.26 / radius, dur = Math.min(0.25, 28 / f);
      o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.35, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.02);
    }

    splash(size, dist, pan) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime + 0.005, near = Math.min(1, 14 / (dist + 5));
      const d = this.out(pan, near * (1.0 + 0.5 * size));
      const o = c.createOscillator(), g = c.createGain(); // body: the cavity closing
      o.frequency.setValueAtTime(150 / size, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
      g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26 + 0.1 * size);
      o.connect(g).connect(d); o.start(t); o.stop(t + 0.6);
      this.burst(d, t, 0.35 + 0.3 * size, 2600, 700, 0.6, 0.9, 0.012);        // the slap
      this.burst(d, t + 0.05, 0.9 + 0.5 * size, 5200, 2200, 0.5, 0.22, 0.12); // spray
      const n = Math.round(12 + 14 * size);
      for (let i = 0; i < n; i++) {
        const r = 0.0014 + 0.0075 * size * Math.random() ** 2;
        this.bubble(d, t + 0.06 + Math.random() ** 1.5 * (0.5 + 0.4 * size), r, 0.05 + 0.13 * Math.random());
      }
      for (let i = 0; i < 16 * size; i++) { // droplets falling back
        const at = t + 0.55 + Math.random() * (0.5 + 0.5 * size);
        this.bubble(d, at, 0.0007 + 0.0014 * Math.random(), 0.02 + 0.05 * Math.random());
      }
    }

    // A wave hitting rock: a deep thud, the crash, then water raining and gurgling back.
    crash(power, dist, pan) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime + 0.005, d = this.out(pan, Math.min(1, 16 / (dist + 6)) * (0.25 + 1.15 * power));
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(105, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.35);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * power + 0.05, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(d); o.start(t); o.stop(t + 0.6);
      this.burst(d, t, 0.7 + 0.9 * power, 1300, 380, 0.4, 0.95, 0.03);
      this.burst(d, t + 0.04, 1.1 + power, 4200, 1900, 0.45, 0.30, 0.10);
      this.burst(d, t + 0.45, 1.3 + power, 6800, 4300, 0.6, 0.10, 0.35);
      for (let i = 0; i < 6 + 14 * power; i++) this.bubble(d, t + 0.4 + Math.random() * 1.5, 0.0012 + 0.0065 * Math.random() ** 2, 0.02 + 0.06 * Math.random());
    }

    // A crest breaking somewhere near the viewer.
    crest(dist, pan) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      if (now - this.lastWash < 0.7) return;
      this.lastWash = now;
      const d = this.out(pan, Math.min(1, 16 / (dist + 8)) * 0.4);
      this.burst(d, now, 1.6 + Math.random(), 1500, 420, 0.4, 0.7, 0.35);
      this.burst(d, now + 0.1, 2.0, 4200, 2400, 0.5, 0.16, 0.5);
    }
  }

  window.SeaAudio = SeaAudio;
})();
