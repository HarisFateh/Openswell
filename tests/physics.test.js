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
