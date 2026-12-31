/* Openswell astronomy. Where the stars, Moon, Sun and planets are for a given
 * moment and place. Moon, Sun and planets follow Paul Schlyter's orbital
 * elements with the main perturbations, good to a few hundredths of a degree
 * for the Sun and Moon. Stars use catalogue positions plus precession.
 */
(function (root) {
  'use strict';
  const R = Math.PI / 180, { sin, cos, sqrt, atan2, asin } = Math;
  const rev = x => ((x % 360) + 360) % 360;
  const mul = (m, v) => [0, 1, 2].map(i => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]);
  const mmul = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
  const flip = m => [0, 1, 2].map(i => [m[0][i], m[1][i], m[2][i]]);
  const unit = v => { const l = Math.hypot(...v); return v.map(c => c / l); };
  const dirOf = (ra, dec) => [cos(dec * R) * cos(ra * R), cos(dec * R) * sin(ra * R), sin(dec * R)];

  const jd = ms => ms / 86400000 + 2440587.5;
  function siderealTime(ms, lon) { // local mean sidereal time, degrees
    const d = jd(ms) - 2451545, T = d / 36525;
    return rev(280.46061837 + 360.98564736629 * d + 0.000387933 * T * T + lon);
  }
  function precession(ms) { // J2000 equator to the equator of date (IAU 1976)
    const T = (jd(ms) - 2451545) / 36525, s = R / 3600;
    const a = (2306.2181 * T + 0.30188 * T * T) * s, z = (2306.2181 * T + 1.09468 * T * T) * s, t = (2004.3109 * T - 0.42665 * T * T) * s;
    const ca = cos(a), sa = sin(a), cz = cos(z), sz = sin(z), ct = cos(t), st = sin(t);
    return [[ca * cz * ct - sa * sz, -sa * cz * ct - ca * sz, -cz * st], [ca * sz * ct + sa * cz, -sa * sz * ct + ca * cz, -sz * st], [ca * st, -sa * st, ct]];
  }

  // N, i, w, a, e, M and their daily rates
  const ORBITS = {
    Moon: [125.1228, -0.0529538083, 5.1454, 0, 318.0634, 0.1643573223, 60.2666, 0.0549, 0, 115.3654, 13.0649929509],
    Mercury: [48.3313, 3.24587e-5, 7.0047, 5e-8, 29.1241, 1.01444e-5, 0.387098, 0.205635, 5.59e-10, 168.6562, 4.0923344368],
    Venus: [76.6799, 2.4659e-5, 3.3946, 2.75e-8, 54.891, 1.38374e-5, 0.72333, 0.006773, -1.302e-9, 48.0052, 1.6021302244],
    Mars: [49.5574, 2.11081e-5, 1.8497, -1.78e-8, 286.5016, 2.92961e-5, 1.523688, 0.093405, 2.516e-9, 18.6021, 0.5240207766],
    Jupiter: [100.4542, 2.76854e-5, 1.303, -1.557e-7, 273.8777, 1.64505e-5, 5.20256, 0.048498, 4.469e-9, 19.895, 0.0830853001],
    Saturn: [113.6634, 2.3898e-5, 2.4886, -1.081e-7, 339.3939, 2.97661e-5, 9.55475, 0.055546, -9.499e-9, 316.967, 0.0334442282]
  };
  const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];
  function orbit(o, d) { // ecliptic rectangular coordinates of date
    const N = (o[0] + o[1] * d) * R, i = (o[2] + o[3] * d) * R, w = (o[4] + o[5] * d) * R, e = o[7] + o[8] * d, M = rev(o[9] + o[10] * d) * R;
    let E = M + e * sin(M) * (1 + e * cos(M));
    for (let k = 0; k < 6; k++) E -= (E - e * sin(E) - M) / (1 - e * cos(E));
    const x = o[6] * (cos(E) - e), y = o[6] * sqrt(1 - e * e) * sin(E), r = Math.hypot(x, y), u = atan2(y, x) + w;
    return { r, lon: atan2(sin(N) * cos(u) + cos(N) * sin(u) * cos(i), cos(N) * cos(u) - sin(N) * sin(u) * cos(i)) / R, lat: asin(sin(u) * sin(i)) / R };
  }
  function bodies(ms) { // directions on the equator of date
    const d = jd(ms) - 2451543.5 + 70 / 86400, ecl = (23.4393 - 3.563e-7 * d) * R, S = x => sin(x * R), C = x => cos(x * R);
    const ws = 282.9404 + 4.70935e-5 * d, es = 0.016709 - 1.151e-9 * d, Ms = rev(356.047 + 0.9856002585 * d);
    const Es = Ms * R + es * S(Ms) * (1 + es * C(Ms)), sx = cos(Es) - es, sy = sqrt(1 - es * es) * sin(Es);
    const rs = Math.hypot(sx, sy), ls = atan2(sy, sx) / R + ws;
    const eq = (lon, lat, r) => {
      const x = r * C(lon) * C(lat), y = r * S(lon) * C(lat), z = r * S(lat);
      return [x, y * cos(ecl) - z * sin(ecl), y * sin(ecl) + z * cos(ecl)];
    };
    const out = { Sun: { dir: unit(eq(ls, 0, rs)), lon: ls } };
    const m = orbit(ORBITS.Moon, d), Mm = rev(115.3654 + 13.0649929509 * d), Nm = 125.1228 - 0.0529538083 * d;
    const Lm = Nm + 318.0634 + 0.1643573223 * d + Mm, D = Lm - (Ms + ws), F = Lm - Nm;
    m.lon += -1.274 * S(Mm - 2 * D) + 0.658 * S(2 * D) - 0.186 * S(Ms) - 0.059 * S(2 * Mm - 2 * D) - 0.057 * S(Mm - 2 * D + Ms) + 0.053 * S(Mm + 2 * D)
      + 0.046 * S(2 * D - Ms) + 0.041 * S(Mm - Ms) - 0.035 * S(D) - 0.031 * S(Mm + Ms) - 0.015 * S(2 * F - 2 * D) + 0.011 * S(Mm - 4 * D);
    m.lat += -0.173 * S(F - 2 * D) - 0.055 * S(Mm - F - 2 * D) - 0.046 * S(Mm + F - 2 * D) + 0.033 * S(F + 2 * D) + 0.017 * S(2 * Mm + F);
    m.r += -0.58 * C(Mm - 2 * D) - 0.46 * C(2 * D);
    out.Moon = { dir: unit(eq(m.lon, m.lat, 1)), lon: m.lon, dist: m.r };
    const sun = [rs * C(ls), rs * S(ls), 0], Mj = rev(19.895 + 0.0830853001 * d), Ma = rev(316.967 + 0.0334442282 * d);
    for (const n of PLANETS) {
      const p = orbit(ORBITS[n], d);
      if (n === 'Jupiter') p.lon += -0.332 * S(2 * Mj - 5 * Ma - 67.6) - 0.056 * S(2 * Mj - 2 * Ma + 21) + 0.042 * S(3 * Mj - 5 * Ma + 21) - 0.036 * S(Mj - 2 * Ma) + 0.022 * C(Mj - Ma) + 0.023 * S(2 * Mj - 3 * Ma + 52) - 0.016 * S(Mj - 5 * Ma - 69);
      if (n === 'Saturn') { p.lon += 0.812 * S(2 * Mj - 5 * Ma - 67.6) - 0.229 * C(2 * Mj - 4 * Ma - 2) + 0.119 * S(Mj - 2 * Ma - 3) + 0.046 * S(2 * Mj - 6 * Ma - 69) + 0.014 * S(Mj - 3 * Ma + 32); p.lat += -0.02 * C(2 * Mj - 4 * Ma - 2) + 0.018 * S(2 * Mj - 6 * Ma - 49); }
      const v = [p.r * C(p.lon) * C(p.lat) + sun[0], p.r * S(p.lon) * C(p.lat) + sun[1], p.r * S(p.lat)], g = Math.hypot(...v);
      const f = Math.acos(Math.max(-1, Math.min(1, (p.r * p.r + g * g - rs * rs) / (2 * p.r * g)))) / R; // phase angle
      const base = { Mercury: -0.36 + 0.027 * f + 2.2e-13 * f ** 6, Venus: -4.34 + 0.013 * f + 4.2e-7 * f ** 3, Mars: -1.51 + 0.016 * f, Jupiter: -9.25 + 0.014 * f, Saturn: -9.0 + 0.044 * f }[n];
      out[n] = { dir: unit([v[0], v[1] * cos(ecl) - v[2] * sin(ecl), v[1] * sin(ecl) + v[2] * cos(ecl)]), mag: base + 5 * Math.log10(p.r * g) - (n === 'Saturn' ? 0.6 : 0) };
    }
    return out;
  }

  // Equator of date to [east, north, up] at a place.
  function horizon(ms, lat, lon) {
    const L = siderealTime(ms, lon) * R, p = lat * R, cl = cos(L), sl = sin(L);
    return [[-sl, cl, 0], [-sin(p) * cl, -sin(p) * sl, cos(p)], [cos(p) * cl, cos(p) * sl, sin(p)]];
  }
  const altaz = v => ({ alt: asin(Math.max(-1, Math.min(1, v[2]))) / R, az: rev(atan2(v[0], v[1]) / R) });
  function moonAt(ms, lat, lon, b = bodies(ms)) { // seen from the surface, not from the Earth's centre
    const v = mul(horizon(ms, lat, lon), b.Moon.dir); return unit([v[0], v[1], v[2] - 1 / b.Moon.dist]);
  }
  const altitude = (ms, lat, lon, who) => altaz(who === 'Moon' ? moonAt(ms, lat, lon) : mul(horizon(ms, lat, lon), bodies(ms).Sun.dir)).alt;

  // First dark moment from ms on, or the darkest one if the night stays bright.
  function nextDark(ms, lat, lon) {
    let best = ms, low = 99;
    for (let t = ms; t < ms + 864e5; t += 6e5) {
      const a = altitude(t, lat, lon, 'Sun'); if (a < -12) return t;
      if (a < low) { low = a; best = t; }
    }
    return best;
  }
  function nextRise(ms, lat, lon, up) { // next moonrise (up) or moonset, or null within 25 hours
    const f = t => altitude(t, lat, lon, 'Moon') + 0.83; // refraction and the Moon's own radius
    let a = f(ms);
    for (let t = ms + 6e5; t < ms + 9e7; t += 6e5) {
      const b = f(t); if (up ? a < 0 && b >= 0 : a >= 0 && b < 0) return t - 6e5 * b / (b - a); a = b;
    }
    return null;
  }

  // Everything the page needs. World axes: x right, y up, -z out to sea, and the
  // sea lies to the south in the northern hemisphere and to the north in the southern.
  function sky(ms, lat, lon) {
    const s = lat >= 0 ? -1 : 1, world = [[s, 0, 0], [0, 0, 1], [0, -s, 0]], b = bodies(ms), pre = precession(ms);
    const H = mmul(world, horizon(ms, lat, lon)), full = mmul(H, pre), back = flip(pre);
    const cosE = b.Sun.dir.reduce((q, v, i) => q + v * b.Moon.dir[i], 0), age = rev(b.Moon.lon - b.Sun.lon);
    return {
      ms, lat, lon, matrix: full, sun: mul(H, b.Sun.dir), moon: mul(world, moonAt(ms, lat, lon, b)),
      lit: (1 - cosE) / 2, age, planets: PLANETS.map(n => ({ name: n, mag: b[n].mag, dir: mul(back, b[n].dir) }))
    };
  }
  function phaseName(age) {
    return ['New Moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full Moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'][Math.floor(rev(age + 7) / 90) * 2 + (rev(age + 7) % 90 < 14 ? 0 : 1)];
  }
  const api = { R, dirOf, mul, mmul, siderealTime, precession, horizon, bodies, altaz, moonAt, altitude, nextDark, nextRise, sky, phaseName, PLANETS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Astro = api;
})(typeof self !== 'undefined' ? self : this);
