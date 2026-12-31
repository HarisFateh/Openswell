/* Openswell wave tank. A direct numerical solution of the full, nonlinear,
 * incompressible Navier-Stokes equations with a free surface, in a vertical
 * slice through the water:
 *
 *   u_t + (u . grad) u = -grad p / rho + nu lap u + g,    div u = 0
 *
 * Nothing is linearised or averaged over depth. Particles carry the water and
 * its velocity (the nonlinear term), a staggered grid adds gravity and
 * viscosity, and a pressure solve makes the flow divergence-free (FLIP, after
 * Brackbill and Ruppel 1986, Zhu and Bridson 2005). The sloping bed enters the
 * pressure solve through open face fractions (Batty et al. 2007).
 */
(function (root) {
  'use strict';
  class Tank {
    constructor(o = {}) {
      const nx = this.nx = o.nx || 240, ny = this.ny = o.ny || 50, dx = this.dx = o.dx || 0.1;
      this.W = nx * dx; this.H = ny * dx; this.depth = o.depth || 2; this.flip = 0.98;
      this.bed = o.bed || (x => Math.max(0, (x - 8) / 6)); this.top = o.top || (() => this.depth);
      const f = n => new Float32Array(n), n = nx * ny;
      this.u = f((nx + 1) * ny); this.v = f(nx * (ny + 1)); this.u0 = f(this.u.length); this.v0 = f(this.v.length);
      this.mu = f(this.u.length); this.mv = f(this.v.length); this.wu = f(this.u.length); this.wv = f(this.v.length); this.wv1 = f(this.v.length);
      this.p = f(n + nx); this.fluid = new Uint8Array(n); this.rho = f(n); this.rhs = f(n); this.dg = f(n); this.r = f(n); this.s = f(n + nx); this.q = f(n); this.y = f(n + nx); // a spare row, so that neighbours above always exist
      const yb = i => this.bed(i * dx) / dx; // bed height in cells
      for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) this.wu[j * (nx + 1) + i] = i === 0 || i === nx ? 0 : Math.max(0, Math.min(1, j + 1 - yb(i)));
      for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) {
        const a = j - yb(i), b = j - yb(i + 1); // height of both ends above the bed
        this.wv1[j * nx + i] = j === 0 || j === ny ? 0 : a >= 0 && b >= 0 ? 1 : a <= 0 && b <= 0 ? 0 : Math.max(a, b) / Math.abs(a - b);
      }
      this.wv.set(this.wv1);
      const P = [], k = 0.25; // four particles to a full cell
      for (let j = 0; j < ny * 2; j++) for (let i = 0; i < nx * 2; i++) {
        const x = (i / 2 + k) * dx, y = (j / 2 + k) * dx;
        if (y > this.bed(x) + 0.1 * dx && y < this.top(x)) P.push(x + (Math.random() - 0.5) * dx * 0.2, y + (Math.random() - 0.5) * dx * 0.2);
      }
      this.n = P.length / 2; this.px = f(this.n); this.py = f(this.n); this.pu = f(this.n); this.pv = f(this.n); this.air = f(this.n); this.foam = f(this.n);
      for (let i = 0; i < this.n; i++) { this.px[i] = P[2 * i]; this.py[i] = P[2 * i + 1]; }
      // How crowded each cell is when the tank is brim-full: the yardstick for finding the surface.
      const keep = [this.n, this.px, this.py, this.pu, this.pv], full = [];
      for (let j = 0; j < ny * 2; j++) for (let i = 0; i < nx * 2; i++) { const x = (i / 2 + k) * dx, y = (j / 2 + k) * dx; if (y > this.bed(x)) full.push(x, y); }
      this.n = full.length / 2; this.px = f(this.n); this.py = f(this.n); this.pu = f(this.n); this.pv = f(this.n);
      for (let i = 0; i < this.n; i++) { this.px[i] = full[2 * i]; this.py[i] = full[2 * i + 1]; }
      this.transfer(); this.full = this.rho.map(q => Math.max(1, q)); [this.n, this.px, this.py, this.pu, this.pv] = keep;
      this.has = new Uint8Array(n); this.open = new Uint8Array(n);
      for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) this.open[o] = (j + 0.6) * dx > this.bed((i + 0.5) * dx) ? 1 : 0;
      this.first = new Int32Array((nx * 2 + 1) * (ny * 2 + 1) + 1); this.order = new Int32Array(this.n);
      this.g = 9.81; this.nu = 1e-6; this.t = 0; this.wave = { H: 0, T: 3, S: 0 }; this.xp = 0; this.up = 0; this.landed = 0; this.airborne = 0;
    }
    // Paddle stroke for a wanted wave height, from Biesel's wavemaker theory.
    setWave(H, T, k) {
      const a = 2 * k * this.depth; this.wave = { H, T, S: H * (Math.sinh(a) + a) / (2 * (Math.cosh(a) - 1)) };
    }
    paddle(dt) {
      const { S, T } = this.wave, w = 2 * Math.PI / T, old = this.xp;
      this.t += dt; const want = S / 2 * (1 - Math.cos(w * this.t)), soft = Math.max(-0.9 * dt * this.dx * 60, Math.min(0.9 * dt * this.dx * 60, want - old));
      this.xp = old + soft; this.up = soft / dt;
      const c = this.xp / this.dx, { nx, ny } = this;
      if (S > 0 || old > 0) for (let i = 0; i < Math.min(nx, c + 4); i++) { const open = Math.max(0, Math.min(1, i + 1 - c)); for (let j = 0; j <= ny; j++) this.wv[j * nx + i] = this.wv1[j * nx + i] * open; }
    }

    transfer() { // particles to grid
      const { nx, ny, dx, u, v, mu, mv, px, py, pu, pv, n, rho, fluid } = this, h = 1 / dx, X = nx + 1;
      u.fill(0); v.fill(0); mu.fill(0); mv.fill(0); rho.fill(0); fluid.fill(0);
      const add = (a, m, w, q, s, x, y, ix, iy) => {
        let i = Math.floor(x), j = Math.floor(y); if (i < 0) i = 0; else if (i > ix - 2) i = ix - 2; if (j < 0) j = 0; else if (j > iy - 2) j = iy - 2;
        const fx = Math.max(0, Math.min(1, x - i)), fy = Math.max(0, Math.min(1, y - j)), o = j * s + i;
        const a0 = (1 - fx) * (1 - fy), a1 = fx * (1 - fy), a2 = (1 - fx) * fy, a3 = fx * fy;
        m[o] += a0; m[o + 1] += a1; m[o + s] += a2; m[o + s + 1] += a3;
        if (a) { a[o] += a0 * q; a[o + 1] += a1 * q; a[o + s] += a2 * q; a[o + s + 1] += a3 * q; }
      };
      for (let p = 0; p < n; p++) {
        const x = px[p] * h, y = py[p] * h;
        add(u, mu, 0, pu[p], X, x, y - 0.5, X, ny); add(v, mv, 0, pv[p], nx, x - 0.5, y, nx, ny + 1);
        add(null, rho, 0, 0, nx, x - 0.5, y - 0.5, nx, ny); fluid[Math.min(ny - 1, y | 0) * nx + Math.min(nx - 1, x | 0)] = 1;
      }
      for (let i = 0; i < u.length; i++) if (mu[i] > 1e-6) u[i] /= mu[i];
      for (let i = 0; i < v.length; i++) if (mv[i] > 1e-6) v[i] /= mv[i];
      if (this.has) this.has.set(fluid);
      this.u0.set(u); this.v0.set(v);
    }

    forces(dt) { // gravity and viscosity
      const { u, v, u0, v0, mu, mv, wu, wv, nx, ny, dx } = this, X = nx + 1;
      for (let i = 0; i < v.length; i++) v[i] -= this.g * dt;
      const lap = (a, b, m, w, s, rows, m1) => { // nu lap u, explicit, in stable sub-steps
        for (let j = 0; j < rows; j++) for (let i = 0; i < s; i++) {
          const o = j * s + i; if (m[o] < 1e-6 || w[o] <= 0) continue; const c = b[o]; let q = 0;
          if (i > 0 && m[o - 1] > 1e-6) q += b[o - 1] - c; if (i < s - 1 && m[o + 1] > 1e-6) q += b[o + 1] - c;
          if (j > 0 && m[o - s] > 1e-6) q += b[o - s] - c; if (j < rows - 1 && m[o + s] > 1e-6) q += b[o + s] - c;
          a[o] += m1 * q;
        }
      };
      const total = this.nu * dt / (dx * dx), steps = Math.max(1, Math.ceil(total / 0.2));
      if (total > 1e-7) for (let k = 0; k < steps; k++) {
        this.r2 = this.r2 || [new Float32Array(u.length), new Float32Array(v.length)]; this.r2[0].set(u); this.r2[1].set(v);
        lap(u, this.r2[0], mu, wu, X, ny, total / steps); lap(v, this.r2[1], mv, wv, nx, ny + 1, total / steps);
      }
    }

    // Pressure. The Poisson equation is solved by conjugate gradients with a modified
    // incomplete Cholesky preconditioner. The surface, where p = 0, is placed inside a cell
    // and not at its edge (ghost fluid method), which is what gives waves the right speed.
    project(dt) {
      const { nx, ny, dx, u, v, wu, wv, fluid, p, rhs, dg, r, s, q, y, rho, full } = this, X = nx + 1, n = nx * ny;
      if (!this.list) { const f = () => new Float32Array(n + nx); this.list = new Int32Array(n); this.phi = f(); this.wL = f(); this.wR = f(); this.ai = f(); this.aj = f(); this.pre = f(); this.g1 = f(); }
      const { list, phi, wL, wR, ai, aj, pre, g1 } = this, ip = Math.min(nx, Math.floor(this.xp / dx)); let m = 0;
      for (let o = 0; o < n; o++) { // distance from cell centre to the surface, in cells, from the share of water around it
        const c = Math.min(1, rho[o] / full[o]); phi[o] = c > 0.5 ? 1 - Math.sqrt(2 - 2 * c) : Math.sqrt(2 * c) - 1; }
      const has = this.has; // a thin spot with water on every side is not a bubble
      for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) {
        if (phi[o] < 0.6 && rho[o] > 0.2) {
          let gap = 0;
          for (let b = -1; b <= 1 && gap < 2; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y1 = j + b; if (x > this.xp / dx - 1 && x < nx && y1 >= 0 && y1 < ny && this.open[y1 * nx + x] && !has[y1 * nx + x]) gap++; }
          if (gap < 2) phi[o] = Math.max(phi[o], 0.6);
        }
        fluid[o] = phi[o] > 0.02 ? 1 : 0;
      }
      const edge = (o, b) => 1 / Math.max(0.12, Math.min(1, phi[o] / (phi[o] - Math.min(-0.001, phi[b]))));
      for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) {
        ai[o] = aj[o] = pre[o] = 0; if (!fluid[o]) { p[o] = 0; continue; }
        const f = j * X + i, l = wL[o] = i <= ip ? 0 : wu[f], R = wR[o] = i + 1 <= ip ? 0 : wu[f + 1], b = wv[o], t = wv[o + nx];
        if (l + R + b + t < 0.02) { fluid[o] = 0; p[o] = 0; continue; }
        list[m++] = o;
      }
      let touch = false, sum = 0;
      for (let k = 0; k < m; k++) {
        const o = list[k], j = o / nx | 0, i = o - j * nx, f = j * X + i, l = wL[o], R = wR[o], b = wv[o], t = wv[o + nx];
        const L1 = i > 0 && l > 0 && !fluid[o - 1], R1 = i < nx - 1 && R > 0 && !fluid[o + 1], B1 = j > 0 && b > 0 && !fluid[o - nx], T1 = j < ny - 1 && t > 0 && !fluid[o + nx];
        dg[o] = l * (L1 ? edge(o, o - 1) : 1) + R * (R1 ? edge(o, o + 1) : 1) + b * (B1 ? edge(o, o - nx) : 1) + t * (T1 ? edge(o, o + nx) : 1);
        ai[o] = i < nx - 1 && fluid[o + 1] ? -R : 0; aj[o] = j < ny - 1 && fluid[o + nx] ? -t : 0;
        let div = R * u[f + 1] + (i + 1 <= ip ? this.up : 0) - l * u[f] - (i <= ip ? this.up : 0) + t * v[o + nx] - b * v[o];
        const crowd = rho[o] / full[o] - 1; if (crowd > 0.1) div -= Math.min(0.5, crowd - 0.1) * 0.08 * dx / dt; // undo particle clumping, which would lose volume
        rhs[o] = -div; sum -= div; if (L1 || R1 || B1 || T1) touch = true;
        const a = o > 0 ? ai[o - 1] * pre[o - 1] : 0, c = o >= nx ? aj[o - nx] * pre[o - nx] : 0;
        let e = dg[o] - a * a - c * c - 0.97 * ((o > 0 ? a * aj[o - 1] * pre[o - 1] : 0) + (o >= nx ? c * ai[o - nx] * pre[o - nx] : 0));
        if (e < 0.25 * dg[o]) e = dg[o]; pre[o] = 1 / Math.sqrt(e);
      }
      if (!touch && m) for (let k = 0; k < m; k++) rhs[list[k]] -= sum / m; // sealed tank: total inflow has to be zero
      const A = z => { for (let k = 0; k < m; k++) { const o = list[k]; q[o] = dg[o] * z[o] + ai[o] * z[o + 1] + aj[o] * z[o + nx] + (o > 0 ? ai[o - 1] * z[o - 1] : 0) + (o >= nx ? aj[o - nx] * z[o - nx] : 0); } };
      const smooth = () => {
        for (let k = 0; k < m; k++) { const o = list[k]; g1[o] = (r[o] - (o > 0 ? ai[o - 1] * pre[o - 1] * g1[o - 1] : 0) - (o >= nx ? aj[o - nx] * pre[o - nx] * g1[o - nx] : 0)) * pre[o]; }
        let z = 0;
        for (let k = m - 1; k >= 0; k--) { const o = list[k]; y[o] = (g1[o] - pre[o] * ((ai[o] ? ai[o] * y[o + 1] : 0) + (aj[o] ? aj[o] * y[o + nx] : 0))) * pre[o]; z += y[o] * r[o]; }
        return z;
      };
      A(p); for (let k = 0; k < m; k++) { const o = list[k]; r[o] = rhs[o] - q[o]; }
      let rz = smooth(), big = 0, it = 0; for (let k = 0; k < m; k++) s[list[k]] = y[list[k]];
      for (; it < 100; it++) {
        A(s); let sq = 0; for (let k = 0; k < m; k++) { const o = list[k]; sq += s[o] * q[o]; } if (sq < 1e-18) break;
        const a = rz / sq; big = 0;
        for (let k = 0; k < m; k++) { const o = list[k]; p[o] += a * s[o]; const e = r[o] -= a * q[o]; if (e > big) big = e; else if (-e > big) big = -e; }
        if (big < 0.004) break;
        const nz = smooth(), b = nz / rz; rz = nz; for (let k = 0; k < m; k++) { const o = list[k]; s[o] = y[o] + b * s[o]; }
      }
      this.iterations = it; this.residual = big / dx;
      const push = (o, b) => fluid[o] && fluid[b] ? p[b] - p[o] : fluid[o] ? -p[o] * edge(o, b) : fluid[b] ? p[b] * edge(b, o) : 0;
      for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) {
        if (i > 0) u[j * X + i] -= push(o - 1, o); if (j > 0) v[o] -= push(o - nx, o);
      }
    }

    // Average of the faces that really carry water, so neither rock nor air leaks in.
    pick(a, m, w, s, x, y, ix, iy, b) {
      let i = Math.floor(x), j = Math.floor(y); if (i < 0) i = 0; else if (i > ix - 2) i = ix - 2; if (j < 0) j = 0; else if (j > iy - 2) j = iy - 2;
      const fx = Math.max(0, Math.min(1, x - i)), fy = Math.max(0, Math.min(1, y - j)), o = j * s + i;
      const a0 = m[o] > 1e-6 && w[o] > 0 ? (1 - fx) * (1 - fy) : 0, a1 = m[o + 1] > 1e-6 && w[o + 1] > 0 ? fx * (1 - fy) : 0;
      const a2 = m[o + s] > 1e-6 && w[o + s] > 0 ? (1 - fx) * fy : 0, a3 = m[o + s + 1] > 1e-6 && w[o + s + 1] > 0 ? fx * fy : 0, t = a0 + a1 + a2 + a3;
      if (t < 1e-6) { this.old = NaN; return NaN; }
      if (b) this.old = (a0 * b[o] + a1 * b[o + 1] + a2 * b[o + s] + a3 * b[o + s + 1]) / t;
      return (a0 * a[o] + a1 * a[o + 1] + a2 * a[o + s] + a3 * a[o + s + 1]) / t;
    }
    advect(dt) { // grid to particles, then move them: this is the (u . grad) u term
      const { nx, ny, dx, u, v, u0, v0, mu, mv, wu, wv, px, py, pu, pv, n, air, flip, rho } = this, X = nx + 1, h = 1 / dx;
      this.fade = Math.exp(-dt / 2.2);
      let landed = 0, airborne = 0; const e = 0.02 * dx, xr = this.W - e;
      for (let p = 0; p < n; p++) {
        let x = px[p], y = py[p];
        const a = this.pick(u, mu, wu, X, x * h, y * h - 0.5, X, ny, u0), a0 = this.old, b = this.pick(v, mv, wv, nx, x * h - 0.5, y * h, nx, ny + 1, v0), b0 = this.old;
        const U = a === a ? a : pu[p], V = b === b ? b : pv[p] - this.g * dt;
        pu[p] = a === a ? flip * (pu[p] + a - a0) + (1 - flip) * a : U; pv[p] = b === b ? flip * (pv[p] + b - b0) + (1 - flip) * b : V;
        const mx = x + 0.5 * dt * U, my = y + 0.5 * dt * V; // midpoint rule
        const c = this.pick(u, mu, wu, X, mx * h, my * h - 0.5, X, ny), d = this.pick(v, mv, wv, nx, mx * h - 0.5, my * h, nx, ny + 1);
        x += dt * (c === c ? c : U); y += dt * (d === d ? d : V);
        if (x < this.xp + e) { x = this.xp + e; if (pu[p] < this.up) pu[p] = this.up; } else if (x > xr) { x = xr; pu[p] = Math.min(0, pu[p]); }
        const bd = this.bed(x) + e;
        if (y < bd) { const s = (this.bed(x + 0.01) - this.bed(x - 0.01)) / 0.02, l = 1 / Math.sqrt(1 + s * s), vn = (-s * pu[p] + pv[p]) * l; y = bd; if (vn < 0) { pu[p] += vn * s * l; pv[p] -= vn * l; } }
        if (y > this.H - e) { y = this.H - e; pv[p] = Math.min(0, pv[p]); }
        px[p] = x; py[p] = y;
        const cell = Math.min(ny - 1, y * h | 0) * nx + Math.min(nx - 1, x * h | 0), thin = rho[cell] < 0.33 * this.full[cell] && y - bd > 0.8 * dx;
        if (thin) { air[p] += dt; airborne++; } else { if (air[p] > 0.08) { landed++; this.foam[p] = 1; } air[p] = 0; }
        this.foam[p] *= this.fade;
      }
      this.landed = landed; this.airborne = airborne;
    }
    // Keep neighbours a minimum distance apart, so water stays evenly filled.
    spread() {
      const { px, py, n, dx, first, order } = this, d = dx * 0.44, h = 2 / dx, cx = this.nx * 2 + 1, cy = this.ny * 2 + 1, e = 0.02 * dx;
      const at = p => Math.min(cy - 1, py[p] * h | 0) * cx + Math.min(cx - 1, px[p] * h | 0);
      first.fill(0); for (let p = 0; p < n; p++) first[at(p) + 1]++;
      for (let i = 1; i < first.length; i++) first[i] += first[i - 1];
      const fill = this.fillAt = this.fillAt || new Int32Array(first.length); fill.set(first); for (let p = 0; p < n; p++) order[fill[at(p)]++] = p;
      for (let p = 0; p < n; p++) {
        const x0 = px[p] * h | 0, y0 = py[p] * h | 0;
        for (let b = Math.max(0, y0 - 1); b <= Math.min(cy - 1, y0 + 1); b++) for (let k = first[b * cx + Math.max(0, x0 - 1)], end = first[b * cx + Math.min(cx - 1, x0 + 1) + 1]; k < end; k++) {
          const q = order[k]; if (q <= p) continue;
          const x = px[q] - px[p], y = py[q] - py[p], r2 = x * x + y * y; if (r2 >= d * d || r2 < 1e-12) continue;
          const r = Math.sqrt(r2), m = 0.4 * (d - r) / r; px[p] -= x * m; py[p] -= y * m; px[q] += x * m; py[q] += y * m;
        }
      }
      for (let p = 0; p < n; p++) { px[p] = Math.max(this.xp + e, Math.min(this.W - e, px[p])); py[p] = Math.max(this.bed(px[p]) + e, Math.min(this.H - e, py[p])); }
    }
    step(dt) { this.spread(); this.paddle(dt); this.transfer(); this.forces(dt); this.project(dt); this.advect(dt); }
    run(dt) { const m = Math.max(1, Math.ceil(dt * 55)); let l = 0; for (let i = 0; i < m; i++) { this.step(dt / m); l += this.landed; } this.landed = l; }

    // Share of water and foam on a map twice as fine as the grid, for drawing.
    paint() {
      const mx = this.nx * 2, my = this.ny * 2, a = this.map = this.map || new Float32Array(mx * my * 4), h = 2 / this.dx, R = 2.8;
      a.fill(0);
      for (let p = 0; p < this.n; p++) {
        const x = this.px[p] * h - 0.5, y = this.py[p] * h - 0.5, f = this.foam[p], i1 = Math.min(mx - 1, Math.floor(x + R)), j1 = Math.min(my - 1, Math.floor(y + R));
        for (let j = Math.max(0, Math.ceil(y - R)); j <= j1; j++) for (let i = Math.max(0, Math.ceil(x - R)); i <= i1; i++) {
          const d = 1 - ((i - x) ** 2 + (j - y) ** 2) / (R * R); if (d <= 0) continue;
          const w = d * d * 0.1218, o = (j * mx + i) * 4; a[o] += w; a[o + 1] += w * f; a[o + 2] += w * Math.abs(this.pu[p]); // 0.1218 makes full water equal 1
        }
      }
      return a;
    }

    // A hand slapping the water: a short outward push.
    push(x, y, radius, speed) {
      for (let i = 0; i < this.n; i++) {
        const a = this.px[i] - x, b = this.py[i] - y, r = Math.hypot(a, b); if (r > radius) continue;
        const k = speed * (1 - r / radius) * 1.2 / Math.max(r, 0.05); this.pu[i] += a * k; this.pv[i] += (b * 0.6 + r * 0.55) * k;
      }
    }
    surface(x) { let m = this.bed(x); for (let i = 0; i < this.n; i++) if (Math.abs(this.px[i] - x) < this.dx * 0.6 && this.air[i] === 0 && this.py[i] > m) m = this.py[i]; return m; }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { Tank }; else root.NavierTank = Tank;
})(typeof self !== 'undefined' ? self : this);
