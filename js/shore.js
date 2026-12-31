/* Openswell shore. Water near land, solved with the nonlinear shallow-water
 * equations (depth-averaged conservation of mass and momentum):
 *
 *   h_t + (hu)_x + (hv)_z = 0
 *   u_t + u u_x + v u_z + g (h + b)_x = -friction        and the same for v
 *
 * The scheme is the momentum-conserving staggered one of Stelling and
 * Duinmeijer (2003). Waves steepen, break into bores, run up dry land and
 * bounce off rocks without any special cases. x is periodic, z points inland.
 */
(function (root) {
  'use strict';
  const NX = 192, NZ = 128, DX = 0.5, W = NX * DX, Z0 = -60, D0 = 3.5;
  const BX = 512, BZ = 768, BZ0 = -64, BL = 128; // baked ground map
  const EPS = 0.004, TAU = Math.PI * 2;
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const wrap = x => x - W * Math.floor(x / W + 0.5);

  // -------------------------------------------------------------- the land
  function hash(i, j) {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, z, cell) { // value noise, periodic over W in x
    const n = W / cell, px = x / cell, pz = z / cell, i = Math.floor(px), j = Math.floor(pz);
    let fx = px - i, fz = pz - j; fx *= fx * (3 - 2 * fx); fz *= fz * (3 - 2 * fz);
    const a = ((i % n) + n) % n, b = (a + 1) % n, s = cell * 97 | 0;
    const p = hash(a + s, j), q = hash(b + s, j), r = hash(a + s, j + 1), t = hash(b + s, j + 1);
    return (p + (q - p) * fx) * (1 - fz) + (r + (t - r) * fx) * fz;
  }
  // x, z, radius x, radius z, top height
  const BOULDERS = {
    beach: [[27, -15, 4.2, 3.2, 1.5], [31.5, -14, 2.6, 2.4, 1.0], [23.5, -13.5, 1.8, 1.5, 0.45], [-34, -8, 3.2, 2.6, 1.7], [-30, -10.5, 1.7, 1.5, 0.6]],
    rocks: [[9, -14, 3.6, 2.8, 2.0], [4.2, -18.5, 1.9, 1.7, 0.7], [-7.5, -13, 3.0, 2.6, 1.5], [-15, -17, 4.2, 3.4, 2.9], [17, -21, 5.0, 3.8, 3.3],
      [24, -14, 3.4, 3.0, 2.2], [0.5, -11, 1.7, 1.5, 0.9], [-25, -13, 4.0, 3.2, 2.1], [33, -18, 4.6, 3.6, 2.7], [-37, -20, 5.6, 4.4, 4.2], [43, -12, 3.2, 3.0, 1.8], [-10, -24, 2.0, 1.8, 0.3]]
  };
  function ground(place, x, z) { // returns [height, rockiness]
    x = wrap(x);
    let b, rock = 0;
    const big = noise(x, z, 12), mid = noise(x, z, 3), fine = noise(x, z, 0.75);
    if (place === 'beach') {
      const s = z + 8.5 + 1.6 * Math.sin(TAU * x / W + 1) + 0.9 * Math.sin(3 * TAU * x / W);
      b = s < 0 ? s * 0.07 : s * 0.095 - 0.03 * Math.max(0, s - 14);
      b += 3.4 * smooth(13, 36, s) * (0.45 + 0.9 * big) + 0.10 * smooth(4, 16, s) * (mid - 0.5);
    } else {
      const s = z + 5.5 + 5 * (big - 0.5);
      const cliff = smooth(-6.5, 1.5, s);
      b = -3.3 + 1.0 * smooth(-40, -9, z) + 4.3 * cliff + 0.05 * Math.max(0, s - 3) + 3 * smooth(16, 40, s) * big;
      rock = smooth(0.04, 0.3, cliff);
      const ridge = 1 - Math.abs(2 * noise(x, z, 6) - 1);
      b += rock * (0.9 * (ridge - 0.6) + 0.9 * (mid - 0.5) + 0.5 * (noise(x, z, 1.5) - 0.5) + 0.3 * (fine - 0.5));
      b += (2.0 - b) * smooth(3.4, 1.4, Math.hypot(x, z)); // a flat ledge to stand on
    }
    b = Math.max(b, -D0);
    for (const [bx, bz, rx, rz, top] of BOULDERS[place]) {
      const dx = wrap(x - bx) / rx, dz = (z - bz) / rz;
      if (dx * dx + dz * dz > 2.6) continue;
      const d = Math.hypot(dx, dz) + 0.55 * (noise(x, z, 1.5) - 0.5) + 0.3 * (mid - 0.5) + 0.12 * (fine - 0.5);
      if (d >= 1) continue;
      const y = -2.4 + (top + 2.4) * Math.pow(1 - d ** 3, 0.55) + 0.35 * (noise(x, z, 1.5) - 0.5) + 0.12 * (fine - 0.5);
      if (y > b) { b = y; rock = 1; }
    }
    return [b, rock];
  }

  // ------------------------------------------------------------- the water
  class Shore {
    constructor() {
      const n = NX * NZ, f = () => new Float32Array(n);
      Object.assign(this, { NX, NZ, DX, W, Z0, D0, BX, BZ, place: null });
      this.b = f(); this.h = f(); this.u = f(); this.v = f(); this.un = f(); this.vn = f();
      this.qx = f(); this.qz = f(); this.z = f(); this.prev = f(); this.foam = f(); this.foam2 = f(); this.wet = f();
      this.t0 = new Float32Array(n * 4); // surface, u, v, foam
      this.t1 = new Float32Array(n * 4); // slope x, slope z, wetness, depth
      this.bed = new Float32Array(BX * BZ * 4);
      this.train = Array.from({ length: 6 }, (_, i) => ({ kx: 0, kz: 0.1, w: 1, a: 0, ph: i * 2.4 }));
      this.surf = 0; this.swash = 0; this.umax = 1; this.hits = []; this.fronts = [];
    }

    setPlace(place) {
      if (place === this.place) return;
      this.place = place;
      const { b, h, bed } = this;
      for (let j = 0, i = 0; j < NZ; j++) for (let x = 0; x < NX; x++, i++) {
        b[i] = ground(place, (x + 0.5) * DX - W / 2, Z0 + (j + 0.5) * DX)[0];
        h[i] = Math.max(0, -b[i]);
      }
      for (const a of [this.u, this.v, this.foam, this.wet]) a.fill(0);
      this.prev.fill(0);
      for (let j = 0, o = 0; j < BZ; j++) for (let x = 0; x < BX; x++, o += 4) {
        const g = ground(place, (x + 0.5) * W / BX - W / 2, BZ0 + (j + 0.5) * BL / BZ);
        bed[o] = g[0]; bed[o + 3] = g[1];
      }
      const at = (x, j) => bed[(Math.max(0, Math.min(BZ - 1, j)) * BX + (x + BX) % BX) * 4];
      for (let j = 0, o = 0; j < BZ; j++) for (let x = 0; x < BX; x++, o += 4) {
        bed[o + 1] = (at(x + 1, j) - at(x - 1, j)) * BX / (2 * W);
        bed[o + 2] = (at(x, j + 1) - at(x, j - 1)) * BZ / (2 * BL);
      }
      // Places where water meets a wall of rock: that is where spray flies.
      this.walls = [];
      for (let j = 34; j < NZ - 1; j++) for (let x = 0; x < NX; x++) {
        const i = j * NX + x; if (b[i] > 0.3) continue;
        let nx = 0, nz = 0;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const c = b[(j + dz) * NX + (x + dx + NX) % NX];
          if (c > 0.35 && c - b[i] > 0.7) { nx -= dx; nz -= dz; }
        }
        if (nx || nz) this.walls.push({ i, x: (x + 0.5) * DX - W / 2, z: Z0 + (j + 0.5) * DX, nx, nz, rest: 0 });
      }
      this.bedDirty = true;
    }

    // Waves arriving from the open sea, limited by the depth they arrive in.
    build(p, Hs, Tp, waveNumber) {
      this.p = p;
      // Periods stop at 8 s: longer swell surges up a slope this short without breaking.
      const T = Math.max(4.5, Math.min(8, p.swell > 0.15 ? p.swellPeriod : Tp)), H = Math.max(0.3, Math.min(2.3, (this.place === 'rocks' ? 0.6 : 0.25) + 0.8 * Hs));
      this.H = H; this.T = T;
      const f = [1, 0.88, 1.13, 0.95, 1.07, 1.3], a = [1, 0.72, 0.6, 0.3, 0.26, 0.24], m = [0, 0, 0, 1, -1, 1];
      const norm = H / 4 / Math.sqrt(a.reduce((s, v) => s + v * v / 2, 0));
      this.train.forEach((t, i) => {
        t.w = TAU * f[i] / T; t.a = a[i] * norm;
        const k = waveNumber(t.w, { gravity: p.gravity, depth: D0 });
        t.kx = Math.min(k * 0.6, 1e9) < TAU / W ? 0 : m[i] * TAU / W; t.kz = Math.sqrt(k * k - t.kx * t.kx);
      });
    }
    incoming(x, z) {
      let s = 0; for (const t of this.train) s += t.a * Math.cos(t.kx * x + t.kz * z + t.ph);
      return s;
    }

    substep(dt) {
      const { b, h, u, v, un, vn, qx, qz, z } = this, g = this.p.gravity, r = dt / DX, nu = this.p.viscosity;
      const n = NX * NZ;
      for (const t of this.train) { t.ph -= t.w * dt; if (t.ph < -1e4) t.ph += TAU * 1500; }
      for (let i = 0; i < n; i++) z[i] = h[i] + b[i];
      for (let j = 0, i = 0; j < NZ; j++) for (let x = 0; x < NX; x++, i++) {
        const e = x === NX - 1 ? i - NX + 1 : i + 1, s = i + NX;
        let d = (u[i] > 0 ? z[i] : z[e]) - Math.max(b[i], b[e]);
        qx[i] = d > 0 ? d * u[i] : 0;
        if (j < NZ - 1) { d = (v[i] > 0 ? z[i] : z[s]) - Math.max(b[i], b[s]); qz[i] = d > 0 ? d * v[i] : 0; } else qz[i] = 0;
      }
      for (let j = 0, i = 0; j < NZ; j++) for (let x = 0; x < NX; x++, i++) {
        const w = x === 0 ? i + NX - 1 : i - 1;
        const q = h[i] - r * (qx[i] - qx[w] + qz[i] - (j ? qz[i - NX] : 0));
        h[i] = q > 0 ? q : 0;
      }
      for (let i = 0; i < n; i++) z[i] = h[i] + b[i];
      let top = 0;
      const drag = (q, d) => { // Manning friction plus the laminar term that matters for thick liquids
        const m = d < 0.01 ? 0.01 : d;
        return q / (1 + dt * (g * 0.0005 * Math.abs(q) / (m * Math.cbrt(m)) + 3 * nu / (m * m)));
      };
      for (let j = 0, i = 0; j < NZ; j++) for (let x = 0; x < NX; x++, i++) {
        const e = x === NX - 1 ? i - NX + 1 : i + 1, w = x === 0 ? i + NX - 1 : i - 1;
        let d = Math.max(z[i], z[e]) - Math.max(b[i], b[e]);
        if (d < EPS) un[i] = 0; else {
          const U = u[i], H = Math.max(0.03, 0.5 * (h[i] + h[e]));
          const q1 = 0.5 * (qx[i] + qx[e]), q0 = 0.5 * (qx[w] + qx[i]);
          let A = q1 * ((q1 > 0 ? U : u[e]) - U) - q0 * ((q0 > 0 ? u[w] : U) - U);
          const c1 = 0.5 * (qz[i] + qz[e]), c0 = j ? 0.5 * (qz[i - NX] + qz[e - NX]) : 0;
          A += c1 * ((c1 > 0 || j === NZ - 1 ? U : u[i + NX]) - U) - c0 * ((c0 > 0 ? u[i - NX] : U) - U);
          let q = drag(U - r * (A / H + g * (z[e] - z[i])), d);
          if (q > 7) q = 7; else if (q < -7) q = -7;
          un[i] = q; if (q > top) top = q; else if (-q > top) top = -q;
        }
        if (j === NZ - 1) { vn[i] = 0; continue; }
        const s = i + NX;
        d = Math.max(z[i], z[s]) - Math.max(b[i], b[s]);
        if (d < EPS) vn[i] = 0; else {
          const V = v[i], H = Math.max(0.03, 0.5 * (h[i] + h[s]));
          const q1 = 0.5 * (qz[i] + qz[s]), q0 = j ? 0.5 * (qz[i - NX] + qz[i]) : qz[i];
          let A = q1 * ((q1 > 0 ? V : v[s]) - V) - q0 * ((q0 > 0 && j ? v[i - NX] : V) - V);
          const c1 = 0.5 * (qx[i] + qx[s]), c0 = 0.5 * (qx[w] + qx[w + NX]);
          A += c1 * ((c1 > 0 ? V : v[e]) - V) - c0 * ((c0 > 0 ? v[w] : V) - V);
          let q = drag(V - r * (A / H + g * (z[s] - z[i])), d);
          if (q > 7) q = 7; else if (q < -7) q = -7;
          vn[i] = q; if (q > top) top = q; else if (-q > top) top = -q;
        }
      }
      this.u = un; this.un = u; this.v = vn; this.vn = v; this.umax = top;
      if (this.closed) return;
      // Offshore edge: pull gently towards the arriving waves, absorb what comes back.
      for (let j = 0; j < 28; j++) {
        const k = 0.35 * (1 - j / 28) ** 2, zz = Z0 + (j + 0.5) * DX;
        for (let x = 0; x < NX; x++) {
          const i = j * NX + x, d = -b[i], eta = this.incoming((x + 0.5) * DX - W / 2, zz);
          h[i] += k * (Math.max(0.1, d + eta) - h[i]);
          this.v[i] += k * (eta * Math.sqrt(g / d) - this.v[i]); this.u[i] *= 1 - k;
        }
      }
    }

    step(dt) {
      const lim = 0.38 * DX / (Math.sqrt(this.p.gravity * (D0 + 1.2)) + Math.max(2, this.umax));
      const m = Math.max(1, Math.ceil(dt / lim));
      for (let i = 0; i < m; i++) this.substep(dt / m);
      this.dress(dt);
    }

    // Foam, wet ground, breaking statistics and the textures for drawing.
    dress(dt) {
      const { b, h, u, v, z, prev, foam, foam2, wet, t0, t1 } = this, n = NX * NZ;
      const fade = Math.exp(-dt / 4.5), dry = Math.exp(-dt / 22);
      let surf = 0, swash = 0; this.fronts.length = 0;
      for (let i = 0; i < n; i++) z[i] = h[i] + b[i];
      for (let j = 0, i = 0, o = 0; j < NZ; j++) for (let x = 0; x < NX; x++, i++, o += 4) {
        const e = x === NX - 1 ? i - NX + 1 : i + 1, w = x === 0 ? i + NX - 1 : i - 1;
        const s = j < NZ - 1 ? i + NX : i, a = j ? i - NX : i, H = h[i];
        const uc = 0.5 * (u[i] + u[w]), vc = 0.5 * (v[i] + v[a]);
        // carry foam with the flow
        const px = x - uc * dt / DX, pz = Math.max(0, Math.min(NZ - 1.001, j - vc * dt / DX));
        const x0 = Math.floor(px), j0 = Math.floor(pz), fx = px - x0, fz = pz - j0;
        const xa = (x0 + NX) % NX, xb = (xa + 1) % NX, ra = j0 * NX, rb = Math.min(NZ - 1, j0 + 1) * NX;
        let f = ((foam[ra + xa] * (1 - fx) + foam[ra + xb] * fx) * (1 - fz) + (foam[rb + xa] * (1 - fx) + foam[rb + xb] * fx) * fz) * fade;
        let sx = 0, sz = 0, surface;
        if (H > EPS) {
          const ze = h[e] > EPS ? z[e] : z[i], zw = h[w] > EPS ? z[w] : z[i], zs = h[s] > EPS ? z[s] : z[i], za = h[a] > EPS ? z[a] : z[i];
          sx = (ze - zw) / (2 * DX); sz = (zs - za) / (2 * DX); surface = z[i];
          const steep = Math.max(Math.abs(ze - z[i]), Math.abs(z[i] - zw), Math.abs(zs - z[i]), Math.abs(z[i] - za)) / DX, speed = Math.sqrt(uc * uc + vc * vc);
          if (steep > 0.2 && speed > 0.5 && j > 24) {
            const src = Math.min(1, (steep - 0.2) * 3); f = Math.min(1, f + src * dt * 9); surf += src * H * speed;
            if (steep > 0.45 && H > 0.35) this.fronts.push(i);
          }
          if (H < 0.12) { swash += speed; if (speed > 0.7) f = Math.min(1, f + dt * 0.8); }
          wet[i] = Math.max(wet[i], Math.min(1, H * 60));
        } else { // let the surface run on under the ground so its edge is a clean line
          let c = 0, q = 0;
          for (const k of [e, w, s, a]) if (h[k] > EPS) { q += z[k]; c++; }
          surface = c ? Math.min(q / c, b[i] - 0.004) : b[i] - 0.25; f *= 0.9;
        }
        wet[i] *= dry; foam2[i] = f;
        t0[o] = surface; t0[o + 1] = uc; t0[o + 2] = vc; t0[o + 3] = f;
        t1[o] = sx; t1[o + 1] = sz; t1[o + 2] = wet[i]; t1[o + 3] = H;
      }
      this.foam = foam2; this.foam2 = foam;
      this.surf = surf / NX; this.swash = swash / NX;
      this.hits.length = 0;
      for (const q of this.walls) {
        q.rest -= dt;
        const rise = (z[q.i] - prev[q.i]) / dt;
        if (rise > 1.3 && h[q.i] > 0.12 && q.rest <= 0) { q.rest = 0.35; this.hits.push({ ...q, y: z[q.i], power: Math.min(1, (rise - 1) / 3) }); }
      }
      prev.set(z);
    }

    inside(x, z) { return z > Z0 + 6 && z < Z0 + NZ * DX - 0.5; }
    sample(a, x, z, stride, off) {
      const px = (wrap(x) + W / 2) / DX - 0.5, pz = Math.max(0, Math.min(NZ - 1.001, (z - Z0) / DX - 0.5));
      const i = Math.floor(px), j = Math.floor(pz), fx = px - i, fz = pz - j, A = (i + NX) % NX, B = (A + 1) % NX;
      const q = (x, y) => a[(y * NX + x) * stride + off];
      return (q(A, j) * (1 - fx) + q(B, j) * fx) * (1 - fz) + (q(A, j + 1) * (1 - fx) + q(B, j + 1) * fx) * fz;
    }
    surface(x, z) { return this.sample(this.t0, x, z, 4, 0); }
    ground(x, z) { // from the baked map, since every falling droplet asks
      const i = Math.min(BX - 1, Math.floor((wrap(x) / W + 0.5) * BX)), j = Math.max(0, Math.min(BZ - 1, Math.floor((z - BZ0) / BL * BZ)));
      return this.bed[(j * BX + i) * 4];
    }
    depth(x, z) { return this.inside(x, z) ? this.sample(this.h, x, z, 1, 0) : 0; }

    // Press a crater into the water and pile the same volume up round its rim.
    drop(x, z, radius, amp, foam) {
      const { h, NX: nx } = this, cx = (wrap(x) + W / 2) / DX - 0.5, cz = (z - Z0) / DX - 0.5, R = Math.ceil(3 * radius / DX);
      for (let j = Math.max(1, Math.ceil(cz - R)); j <= Math.min(NZ - 2, cz + R); j++) for (let i = Math.ceil(cx - R); i <= cx + R; i++) {
        const o = j * nx + ((i % nx) + nx) % nx, q = ((i - cx) ** 2 + (j - cz) ** 2) * DX * DX / (radius * radius);
        if (h[o] < 0.05) continue;
        h[o] = Math.max(h[o] * 0.35, h[o] - Math.min(amp, h[o] * 0.6) * (1 - q) * Math.exp(-q));
        this.foam[o] = Math.min(1, this.foam[o] + foam * Math.exp(-q * 0.9));
      }
    }
  }
  const api = { Shore, ground };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ShoreModel = api;
})(typeof self !== 'undefined' ? self : this);
