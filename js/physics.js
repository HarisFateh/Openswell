/* Openswell physics.
 *
 * Small-amplitude free-surface waves, solved mode by mode in Fourier space.
 * Each wavenumber k evolves with the exact solution of the linearised problem:
 *
 *   omega^2 = (g k + (sigma/rho) k^3) tanh(k d)      dispersion
 *   amplitude ~ exp(-2 nu k^2 t)                     Lamb's viscous damping
 *
 * There is no time-stepping error: a mode is rotated by exactly omega*dt.
 * Plain script, no dependencies. Works in the browser and in Node (tests).
 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const SIGMA_RHO = 7.28e-5; // surface tension / density of water, m^3/s^2

  function omega(k, p) {
    return Math.sqrt((p.gravity * k + SIGMA_RHO * k * k * k) * Math.tanh(Math.min(k * p.depth, 20)));
  }

  // ---------------------------------------------------------------- 2D FFT
  class FFT2 {
    constructor(n) {
      this.n = n;
      const bits = Math.log2(n);
      this.rev = new Uint16Array(n);
      for (let i = 0; i < n; i++) {
        let r = 0;
        for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
        this.rev[i] = r;
      }
      this.cos = new Float32Array(n / 2);
      this.sin = new Float32Array(n / 2);
      for (let i = 0; i < n / 2; i++) {
        this.cos[i] = Math.cos(TAU * i / n);
        this.sin[i] = Math.sin(TAU * i / n);
      }
    }
    // sign = +1: sum of c_k exp(+ikx). sign = -1: forward sum. No scaling.
    run(re, im, sign) {
      const { n, rev, cos, sin } = this;
      for (let y = 0; y < n; y++) {
        const o = y * n;
        for (let i = 0; i < n; i++) {
          const j = rev[i];
          if (j > i) {
            let t = re[o + i]; re[o + i] = re[o + j]; re[o + j] = t;
            t = im[o + i]; im[o + i] = im[o + j]; im[o + j] = t;
          }
        }
        for (let half = 1, step = n / 2; half < n; half *= 2, step /= 2) {
          for (let s = 0; s < n; s += half * 2) {
            for (let j = 0; j < half; j++) {
              const c = cos[j * step], w = sign * sin[j * step];
              const a = o + s + j, b = a + half;
              const xr = re[b] * c - im[b] * w, xi = re[b] * w + im[b] * c;
              re[b] = re[a] - xr; im[b] = im[a] - xi;
              re[a] += xr; im[a] += xi;
            }
          }
        }
      }
      // Columns: whole rows are combined at once, which is kind to the cache.
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) {
          for (let x = 0; x < n; x++) {
            const a = i * n + x, b = j * n + x;
            let t = re[a]; re[a] = re[b]; re[b] = t;
            t = im[a]; im[a] = im[b]; im[b] = t;
          }
        }
      }
      for (let half = 1, step = n / 2; half < n; half *= 2, step /= 2) {
        for (let s = 0; s < n; s += half * 2) {
          for (let j = 0; j < half; j++) {
            const c = cos[j * step], w = sign * sin[j * step];
            let a = (s + j) * n, b = a + half * n;
            for (let x = 0; x < n; x++, a++, b++) {
              const xr = re[b] * c - im[b] * w, xi = re[b] * w + im[b] * c;
              re[b] = re[a] - xr; im[b] = im[a] - xi;
              re[a] += xr; im[a] += xi;
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------- spectrum
  // JONSWAP (Hasselmann et al. 1973), frequency spectrum in m^2 s.
  function jonswapPeak(p) {
    return 22 * Math.cbrt(p.gravity * p.gravity / (Math.max(p.wind, 0.3) * p.fetch * 1000));
  }
  function jonswap(w, p, wp) {
    if (p.wind < 0.3 || w <= 0) return 0;
    const g = p.gravity;
    const alpha = 0.076 * Math.pow(p.wind * p.wind / (p.fetch * 1000 * g), 0.22);
    const s = w <= wp ? 0.07 : 0.09;
    const r = Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp));
    return alpha * g * g / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(3.3, r);
  }
  // TMA finite-depth correction (Kitaigorodskii).
  function depthFactor(k, d) {
    const kd = k * d;
    if (kd > 10) return 1;
    return Math.tanh(kd) ** 2 / (1 + 2 * kd / Math.sinh(2 * kd));
  }

  // Normalisation of the cos^2s(theta/2) directional spread, tabulated.
  const spreadNorm = (() => {
    const t = new Float64Array(101);
    for (let s = 0; s <= 100; s++) {
      let sum = 0;
      for (let i = 0; i < 720; i++) sum += Math.pow(Math.cos((i / 720 - 0.5) * Math.PI) ** 2, s);
      t[s] = 720 / (sum * TAU);
    }
    return s => { const i = Math.min(99, Math.floor(s)); return t[i] + (t[i + 1] - t[i]) * (s - i); };
  })();
  function spread(theta, s) {
    return spreadNorm(s) * Math.pow(Math.cos(theta / 2) ** 2, s);
  }

  function rng(seed) { // mulberry32
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // --------------------------------------------- one periodic band of sea
  class Cascade {
    constructor(n, size, kMin, kMax, seed, fft) {
      Object.assign(this, { n, size, kMin, kMax, fft });
      const m = n * n, f = () => new Float32Array(m);
      this.ar = f(); this.ai = f(); this.br = f(); this.bi = f();
      this.gr = f(); this.gi = f(); this.kx = f(); this.kz = f(); this.k = f();
      this.w = f(); this.ph = f(); this.q = f();
      this.re = [f(), f(), f()]; this.im = [f(), f(), f()];
      this.foam = f();
      this.disp = new Float32Array(m * 4);  // Dx, h, Dz, foam
      this.slope = new Float32Array(m * 4); // dh/dx, dh/dz, divergence of D, unused
      this.foldAt = 0.25; // set so foam cover is roughly what is observed at sea for a given wind
      this.slopeVar = 0; this.variance = 0; this.breaking = 0;
      const r = rng(seed);
      for (let j = 0, i = 0; j < n; j++) for (let x = 0; x < n; x++, i++) {
        const mx = x < n / 2 ? x : x - n, mz = j < n / 2 ? j : j - n;
        this.kx[i] = TAU * mx / size; this.kz[i] = TAU * mz / size;
        this.k[i] = (mx === -n / 2 || mz === -n / 2) ? 0 : Math.hypot(this.kx[i], this.kz[i]);
        const a = Math.sqrt(-Math.log(1 - r())), b = TAU * r(); // E|g|^2 = 1
        this.gr[i] = a * Math.cos(b); this.gi[i] = a * Math.sin(b);
        this.ph[i] = 0;
      }
    }

    build(p) {
      const { n, k, kx, kz, ar, ai, br, bi, gr, gi } = this;
      const m = n * n, dk2 = (TAU / this.size) ** 2;
      const wp = jonswapPeak(p), wd = p.windDir * Math.PI / 180, sd = wd + 0.6;
      const ws = TAU / p.swellPeriod, swell = this.kMin === 0 && p.swell > 0;
      const wind = new Float32Array(m), sw = new Float32Array(m);
      let swSum = 0;
      for (let i = 0; i < m; i++) {
        const K = k[i];
        if (K === 0) { this.w[i] = 0; this.q[i] = 0; continue; }
        const w = this.w[i] = omega(K, p);
        this.q[i] = Math.min(3, 1 / Math.tanh(Math.min(K * p.depth, 20))) / K;
        const dw = (omega(K * 1.001, p) - omega(K * 0.999, p)) / (0.002 * K);
        const th = Math.atan2(kz[i], kx[i]);
        if (K >= this.kMin && K < this.kMax) {
          const s = Math.max(1, Math.min(10, w < wp ? 10 * (w / wp) ** 5 : 10 * (w / wp) ** -2.5));
          const S = jonswap(w, p, wp) * depthFactor(K, p.depth) * spread(th - wd, s) * dw / K;
          // Steady sea: short waves are worn down by viscosity over about a minute.
          wind[i] = S * dk2 / 2 * Math.exp(-4 * p.viscosity * K * K * 60);
        }
        if (swell) {
          sw[i] = Math.exp(-(((w - ws) / (0.09 * ws)) ** 2)) * spread(th - sd, 40) * dw / K;
          swSum += 2 * sw[i] * (gr[i] ** 2 + gi[i] ** 2);
        }
      }
      const swScale = swSum > 0 ? (p.swell / 4) ** 2 / swSum : 0; // gives the exact height asked for
      let v = 0, sv = 0;
      for (let i = 0; i < m; i++) {
        const E = wind[i] + sw[i] * swScale, a = Math.sqrt(E);
        ar[i] = gr[i] * a; ai[i] = gi[i] * a;
        const e = 2 * (ar[i] ** 2 + ai[i] ** 2);
        v += e; sv += e * k[i] * k[i];
      }
      for (let j = 0, i = 0; j < n; j++) for (let x = 0; x < n; x++, i++) {
        const o = ((n - j) % n) * n + (n - x) % n;
        br[i] = ar[o]; bi[i] = -ai[o];
      }
      this.variance = v; this.slopeVar = sv;
    }

    step(dt) {
      const { n, ar, ai, br, bi, kx, kz, k, q, w, ph, foam, disp, slope } = this;
      const [r0, r1, r2] = this.re, [i0, i1, i2] = this.im, m = n * n;
      for (let i = 0; i < m; i++) {
        const K = k[i];
        if (K === 0) { r0[i] = i0[i] = r1[i] = i1[i] = r2[i] = i2[i] = 0; continue; }
        let f = ph[i] + w[i] * dt; if (f > TAU) f -= TAU; ph[i] = f;
        const c = Math.cos(f), s = Math.sin(f);
        const hr = (ar[i] + br[i]) * c + (ai[i] - bi[i]) * s;
        const hi = (ai[i] + bi[i]) * c + (br[i] - ar[i]) * s;
        const X = kx[i], Z = kz[i], Q = q[i];
        // Real fields packed in pairs. Displacement is i(k/|k|)coth(kd)h, the Gerstner motion.
        const a = 1 - X * Q;            // h + i Dx
        r0[i] = hr * a; i0[i] = hi * a;
        r1[i] = -hr * Z - hi * X;       // dh/dx + i dh/dz
        i1[i] = -hi * Z + hr * X;
        const b = Z * Q - K * K * Q;    // Dz + i div D
        r2[i] = -hi * b; i2[i] = hr * b;
      }
      for (let f = 0; f < 3; f++) this.fft.run(this.re[f], this.im[f], 1);
      const fade = Math.exp(-dt / 3.2);
      let brk = 0;
      for (let i = 0, o = 0; i < m; i++, o += 4) {
        const fold = -i2[i] - this.foldAt; // surface squeezed this hard: the crest breaks
        let fo = foam[i] * fade;
        if (fold > 0) { fo = Math.min(1, fo + fold * dt * 40); brk++; }
        foam[i] = fo;
        disp[o] = i0[i]; disp[o + 1] = r0[i]; disp[o + 2] = r2[i]; disp[o + 3] = fo;
        slope[o] = r1[i]; slope[o + 1] = i1[i]; slope[o + 2] = i2[i];
      }
      this.breaking = brk / m;
    }

    height(x, z) {
      return bilinear(this.disp, this.n, x / this.size, z / this.size, 4, 1);
    }
    divergence(x, z) {
      return bilinear(this.slope, this.n, x / this.size, z / this.size, 4, 2);
    }
  }

  function bilinear(a, n, u, v, stride, off) {
    const x = (u - Math.floor(u)) * n, y = (v - Math.floor(v)) * n;
    const x0 = Math.floor(x) % n, y0 = Math.floor(y) % n, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    const fx = x - Math.floor(x), fy = y - Math.floor(y);
    const g = (i, j) => a[(j * n + i) * stride + off];
    return (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
  }

  // ---------------------------------------------- waves made by a splash
  // A square patch around the viewer. State is (h, w) with w = h_t / omega, so
  // each fixed step is one exact rotation times the viscous decay.
  class SplashField {
    constructor(n, size) {
      this.n = n; this.size = size; this.fft = new FFT2(n);
      const m = n * n, f = () => new Float32Array(m);
      this.hr = f(); this.hi = f(); this.wr = f(); this.wi = f();
      this.c = f(); this.s = f(); this.re = f(); this.im = f();
      this.src = f(); this.foam = f(); this.tex = new Float32Array(m * 4); // h, dh/dx, dh/dz, foam
      this.dt = 1 / 60; this.acc = 0; this.energy = 0; this.dirty = false;
      this.absorb = 0.07; // artificial, 1/s, so waves die before crossing the periodic edge
    }
    build(p) {
      const { n, size, dt } = this;
      for (let j = 0, i = 0; j < n; j++) for (let x = 0; x < n; x++, i++) {
        const mx = x < n / 2 ? x : x - n, mz = j < n / 2 ? j : j - n;
        const K = (mx === -n / 2 || mz === -n / 2) ? 0 : TAU / size * Math.hypot(mx, mz);
        const w = K ? omega(K, p) : 0;
        const e = K ? Math.exp(-(2 * p.viscosity * K * K + this.absorb) * dt) : 0;
        this.c[i] = e * Math.cos(w * dt); this.s[i] = e * Math.sin(w * dt);
      }
    }
    contains(x, z) { return Math.hypot(x, z) < this.size * 0.46; }
    // Crater with a raised rim and zero net volume: -A (1 - r^2/a^2) exp(-r^2/a^2)
    drop(x, z, radius, amp, foam) {
      if (!this.contains(x, z)) return;
      const { n, size } = this, cell = size / n;
      const cx = (x / size + 0.5) * n, cz = (z / size + 0.5) * n, R = Math.ceil(radius * 3 / cell);
      for (let j = Math.floor(cz) - R; j <= cz + R; j++) for (let i = Math.floor(cx) - R; i <= cx + R; i++) {
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const u = ((i - cx) ** 2 + (j - cz) ** 2) * cell * cell / (radius * radius), o = j * n + i;
        this.src[o] -= amp * (1 - u) * Math.exp(-u);
        this.foam[o] = Math.min(1, this.foam[o] + foam * Math.exp(-u * 0.9));
      }
      this.energy = Math.max(this.energy, amp); this.dirty = true;
    }
    get active() { return this.energy > 0.002 || this.dirty; }
    step(dt) {
      const { n, hr, hi, wr, wi, re, im, c, s, tex, foam } = this, m = n * n;
      if (this.dirty) {
        re.set(this.src); im.fill(0); this.src.fill(0); this.dirty = false;
        this.fft.run(re, im, -1);
        for (let i = 0; i < m; i++) { hr[i] += re[i] / m; hi[i] += im[i] / m; }
      }
      this.acc = Math.min(this.acc + dt, 0.07);
      while (this.acc >= this.dt) {
        this.acc -= this.dt;
        for (let i = 0; i < m; i++) {
          const a = hr[i], b = hi[i], u = wr[i], v = wi[i], C = c[i], S = s[i];
          hr[i] = a * C + u * S; hi[i] = b * C + v * S;
          wr[i] = u * C - a * S; wi[i] = v * C - b * S;
        }
      }
      re.set(hr); im.set(hi);
      this.fft.run(re, im, 1);
      const inv = n / (2 * this.size), fade = Math.exp(-dt / 2.6), mask = n - 1;
      let e = 0, fm = 0;
      for (let j = 0, i = 0, o = 0; j < n; j++) {
        const up = ((j - 1) & mask) * n, dn = ((j + 1) & mask) * n, row = j * n;
        for (let x = 0; x < n; x++, i++, o += 4) {
          const h = re[i], f = foam[i] *= fade;
          tex[o] = h;
          tex[o + 1] = (re[row + ((x + 1) & mask)] - re[row + ((x - 1) & mask)]) * inv;
          tex[o + 2] = (re[dn + x] - re[up + x]) * inv;
          tex[o + 3] = f;
          const ah = h < 0 ? -h : h; if (ah > e) e = ah; if (f > fm) fm = f;
        }
      }
      this.energy = Math.max(e, fm * 0.1);
    }
    height(x, z) {
      if (!this.active || !this.contains(x, z)) return 0;
      return bilinear(this.tex, this.n, x / this.size + 0.5, z / this.size + 0.5, 4, 0);
    }
  }

  // ----------------------------------------------------------- whole sea
  class Sea {
    constructor(n = 128, splashN = 256) {
      const fft = new FFT2(n), k1 = TAU / 67 * 3, k2 = TAU / 9.3 * 3;
      this.cascades = [
        new Cascade(n, 520, 0, k1, 11, fft),
        new Cascade(n, 67, k1, k2, 23, fft),
        new Cascade(n, 9.3, k2, 1e9, 37, fft)
      ];
      this.splash = new SplashField(splashN, 100);
    }
    build(p) {
      for (const c of this.cascades) c.build(p);
      this.splash.build(p);
      this.Hs = 4 * Math.sqrt(this.cascades.reduce((s, c) => s + c.variance, 0));
      // Report the peak of whichever system carries more energy.
      const windHs = Math.sqrt(Math.max(0, this.Hs ** 2 - p.swell ** 2));
      this.Tp = windHs >= p.swell ? TAU / jonswapPeak(p) : p.swellPeriod;
      this.wavelength = TAU / waveNumber(TAU / this.Tp, p);
    }
    step(dt, few) {
      // Beside the shore the longest band is only seen far out, so every second frame will do.
      this.odd = !this.odd; this.held = (this.held || 0) + dt;
      this.cascades.forEach((c, i) => {
        if (i > 0) c.step(dt); else if (!few || this.odd) { c.step(this.held); this.held = 0; }
      });
      if (this.splash.active) this.splash.step(dt);
    }
    height(x, z) {
      return this.cascades[0].height(x, z) + this.cascades[1].height(x, z) + this.splash.height(x, z);
    }
  }

  // Inverse of the dispersion relation, by bisection.
  function waveNumber(w, p) {
    let lo = 1e-6, hi = 1e4;
    for (let i = 0; i < 80; i++) { const mid = Math.sqrt(lo * hi); omega(mid, p) < w ? lo = mid : hi = mid; }
    return lo;
  }

  const api = { omega, waveNumber, jonswap, jonswapPeak, FFT2, Cascade, SplashField, Sea };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Physics = api;
})(typeof self !== 'undefined' ? self : this);
