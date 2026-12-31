// Run with: node tests/physics.test.js
const assert = require('assert');
const { omega, waveNumber, jonswap, jonswapPeak, FFT2, Sea, SplashField } = require('../js/physics.js');
const p = { wind: 10, windDir: 0, fetch: 100, swell: 0, swellPeriod: 10, depth: 500, gravity: 9.81, viscosity: 1e-6 };
const ok = (name, got, want, tol) => {
  const err = Math.abs(got - want) / Math.abs(want);
  console.log(`${err <= tol ? 'ok  ' : 'FAIL'} ${name}: ${got.toPrecision(5)} (expected ${want.toPrecision(5)})`);
  assert(err <= tol, name);
};
const std = a => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };

// Dispersion: a 10 s wave in deep water is g T^2 / 2 pi = 156 m long. Shallow waves travel at sqrt(g d).
ok('deep-water wavelength, 10 s', 2 * Math.PI / waveNumber(2 * Math.PI / 10, p), 9.81 * 100 / (2 * Math.PI), 0.001);
ok('shallow-water speed, d = 2 m', omega(0.01, { ...p, depth: 2 }) / 0.01, Math.sqrt(9.81 * 2), 0.001);

// FFT round trip.
{
  const n = 64, f = new FFT2(n), a = Float32Array.from({ length: n * n }, (_, i) => Math.sin(i * 1.7) + (i % 5)), re = a.slice(), im = new Float32Array(n * n);
  f.run(re, im, -1); f.run(re, im, 1);
  ok('FFT round trip', re[777] / (n * n), a[777], 1e-4);
}

// The simulated surface has the wave height that the JONSWAP spectrum predicts.
{
  let m0 = 0; const wp = jonswapPeak(p);
  for (let w = 0.2; w < 12; w += 0.002) m0 += jonswap(w, p, wp) * 0.002;
  const sea = new Sea(); sea.build(p); sea.step(0);
  const v = sea.cascades.reduce((s, c) => s + std(Array.from(c.re[0])) ** 2, 0);
  ok('simulated Hs = spectrum of generated modes', 4 * Math.sqrt(v), sea.Hs, 0.01);
  ok('simulated Hs vs JONSWAP integral (one random sea)', sea.Hs, 4 * Math.sqrt(m0), 0.15);
  sea.build({ ...p, wind: 0, swell: 2 }); sea.step(1.3);
  ok('swell height as requested', 4 * std(Array.from(sea.cascades[0].re[0])), 2, 0.25);
}

// A single mode in the splash field: frequency from the dispersion relation, decay exp(-2 nu k^2 t).
{
  const q = { ...p, viscosity: 1e-3 }, s = new SplashField(64, 20); s.absorb = 0; s.build(q);
  const m = 8, k = 2 * Math.PI * m / 20; s.hr[m] = s.hr[64 - m] = 0.05; s.energy = 1;
  const steps = 600, t = steps / 60;
  for (let i = 0; i < steps; i++) s.step(1 / 60 + (i ? 0 : 1e-6));
  const amp = Math.hypot(s.hr[m], s.wr[m]) / 0.05;
  ok('viscous decay after 10 s', amp, Math.exp(-2 * q.viscosity * k * k * t), 0.001);
  ok('phase after 10 s', Math.cos(Math.atan2(-s.wr[m], s.hr[m])), Math.cos(omega(k, q) * t), 0.01);
}

// A splash moves water about but adds none.
{
  const s = new SplashField(256, 100); s.build(p); s.drop(3, -12, 1.2, 0.5, 0);
  const net = s.src.reduce((a, v) => a + v, 0), moved = s.src.reduce((a, v) => a + Math.abs(v), 0);
  console.log(`${Math.abs(net / moved) < 0.01 ? 'ok  ' : 'FAIL'} splash conserves volume: net/moved = ${(net / moved).toExponential(1)}`);
  assert(Math.abs(net / moved) < 0.01);
}
console.log('All checks passed.');

// ------------------------------------------------------------------- shore
{
  const { Shore } = require('../js/shore.js');
  const calm = new Shore(); calm.setPlace('rocks'); calm.build(p, 0, 8, waveNumber); calm.train.forEach(t => { t.a = 0; });
  for (let i = 0; i < 300; i++) calm.step(1 / 60);
  assert(calm.umax < 1e-3, `still water moved at ${calm.umax} m/s`);
  console.log(`ok   still water stays still round rocks: ${calm.umax.toExponential(1)} m/s`);

  // Dam break on a flat wet bed: the bore has to match Stoker's exact solution.
  const s = new Shore(); s.setPlace('beach'); s.build(p, 1, 8, waveNumber); s.closed = true;
  const { NX, NZ, DX } = s, hl = 2, hr = 0.5, g = p.gravity; s.b.fill(0);
  for (let i = 0; i < NX * NZ; i++) s.h[i] = Math.floor(i / NX) < 40 ? hl : hr;
  const mass = s.h.reduce((a, v) => a + v, 0);
  for (let i = 0; i < 240; i++) s.substep(1 / 80);
  let hm = 1; for (let lo = hr, hi = hl, i = 0; i < 60; i++) { hm = (lo + hi) / 2; const f = 2 * (Math.sqrt(g * hl) - Math.sqrt(g * hm)) - (hm - hr) * Math.sqrt(g / 2 * (1 / hm + 1 / hr)); f > 0 ? lo = hm : hi = hm; }
  const speed = Math.sqrt(g * hm / hr * (hm + hr) / 2);
  let front = 0; for (let j = 0; j < NZ; j++) if (s.h[j * NX + 9] > (hm + hr) / 2) front = j;
  ok('dam break: water level behind the bore', s.h[50 * NX + 9], hm, 0.02);
  ok('dam break: bore speed', (front + 1 - 40) * DX / 3, speed, 0.05);
  ok('water volume is conserved', s.h.reduce((a, v) => a + v, 0), mass, 1e-4);
  console.log('All shore checks passed.');
}

// --------------------------------------------------------------------- sky
{ // Reference altitudes and azimuths from the independent astronomy-engine library, Helsinki.
  const A = require('../js/astro.js'), ms = Date.UTC(2026, 11, 31, 18, 52), at = [60.17, 24.94], b = A.bodies(ms), H = A.horizon(ms, ...at);
  const check = (name, got, alt, az, tol) => {
    const off = Math.hypot(got.alt - alt, (got.az - az) * Math.cos(alt * A.R));
    console.log(`${off < tol ? 'ok  ' : 'FAIL'} ${name}: ${off.toFixed(3)} degrees from the reference`); assert(off < tol, name);
  };
  check('Moon', A.altaz(A.moonAt(ms, ...at)), -38.505, 37.597, 0.1);
  check('Jupiter', A.altaz(A.mul(H, b.Jupiter.dir)), 6.457, 73.899, 0.05);
  check('Saturn', A.altaz(A.mul(H, b.Saturn.dir)), 23.535, 223.972, 0.05);
  check('Sirius', A.altaz(A.mul(H, A.mul(A.precession(ms), A.dirOf(101.2872, -16.7161)))), 1.936, 129.678, 0.02);
  const rise = A.nextRise(ms, ...at, true) - Date.UTC(2027, 0, 1, 0, 48, 20);
  console.log(`ok   moonrise: ${Math.round(rise / 1000)} s from the reference`); assert(Math.abs(rise) < 120e3);
}

// ------------------------------------------------------ full Navier-Stokes
{
  const { Tank } = require('../js/navier.js');
  // Sloshing in a closed tank against the exact small-wave period.
  const L = 4, a = 0.08, t = new Tank({ nx: 40, ny: 30, dx: 0.1, depth: 1, bed: () => 0, top: x => 1 + a * Math.cos(Math.PI * x / L) });
  const mode = () => { let c = 0; for (let i = 0; i < t.n; i++) c += t.py[i] * Math.cos(Math.PI * t.px[i] / L); return c; };
  const mean = () => t.py.reduce((s, v) => s + v, 0) / t.n;
  let was = mode(); const zero = [], y0 = mean();
  for (let i = 1; i <= 900; i++) { t.step(0.01); const m = mode(); if (was * m < 0) zero.push(i * 0.01 - 0.01 * Math.abs(m) / (Math.abs(m) + Math.abs(was))); was = m; }
  ok('Navier-Stokes: sloshing period', 2 * (zero[zero.length - 1] - zero[0]) / (zero.length - 1), 2 * Math.PI / omega(Math.PI / L, { gravity: 9.81, depth: 1 }), 0.03);
  ok('Navier-Stokes: water level kept', mean(), y0, 0.03);
  // Taylor-Green vortex in a full box: an exact solution of the equations, fading as exp(-2 nu k^2 t).
  const b = new Tank({ nx: 40, ny: 40, dx: 0.05, depth: 2, bed: () => 0, top: () => 2 }), k = Math.PI / 2; b.g = 0; b.nu = 0.05;
  for (let i = 0; i < b.n; i++) { b.pu[i] = Math.sin(k * b.px[i]) * Math.cos(k * b.py[i]); b.pv[i] = -Math.cos(k * b.px[i]) * Math.sin(k * b.py[i]); }
  const speed = () => { let s = 0; for (let i = 0; i < b.n; i++) s += b.pu[i] * Math.sin(k * b.px[i]) * Math.cos(k * b.py[i]) - b.pv[i] * Math.cos(k * b.px[i]) * Math.sin(k * b.py[i]); return s / b.n; };
  const s0 = speed(); for (let i = 0; i < 200; i++) b.step(0.01);
  ok('Navier-Stokes: Taylor-Green vortex decay after 2 s', speed() / s0, Math.exp(-2 * b.nu * k * k * 2), 0.05);
}
