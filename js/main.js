/* Openswell: controls, camera, droplets and the frame loop. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const canvas = $('sea'), G = 9.81;

  // ------------------------------------------------------------ parameters
  const viscName = v => v < 1e-5 ? 'water' : v < 4e-5 ? 'thin oil' : v < 4e-4 ? 'olive oil' : v < 3e-3 ? 'motor oil' : 'honey';
  const CONTROLS = [ // key, label, min, max, step, default, format, log scale
    ['wind', 'Wind speed', 0, 25, 0.5, 8, v => `${v.toFixed(1)} m/s`],
    ['windDir', 'Wind direction', 0, 360, 5, 120, v => `${v.toFixed(0)}°`],
    ['fetch', 'Fetch', 1, 1000, 0.01, 60, v => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} km`, true],
    ['swell', 'Swell height', 0, 8, 0.1, 0.8, v => `${v.toFixed(1)} m`],
    ['swellPeriod', 'Swell period', 5, 16, 0.5, 9, v => `${v.toFixed(1)} s`],
    ['depth', 'Water depth', 1, 1000, 0.01, 200, v => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} m`, true],
    ['gravity', 'Gravity', 1.6, 25, 0.1, G, v => `${v.toFixed(1)} m/s²`],
    ['viscosity', 'Viscosity', 1e-6, 1e-2, 0.01, 1e-6, viscName, true],
    ['sun', 'Sun height', -6, 60, 1, 13, v => `${v.toFixed(0)}°`]
  ];
  const DEFAULTS = Object.fromEntries(CONTROLS.map(c => [c[0], c[5]]));
  const PRESETS = {
    Calm: { wind: 3, fetch: 10, swell: 0.2, swellPeriod: 8, sun: 5 },
    Breeze: {},
    Swell: { wind: 5, fetch: 40, swell: 3, swellPeriod: 12, sun: 24 },
    Storm: { wind: 22, fetch: 260, swell: 2.5, swellPeriod: 12, sun: 9 },
    Lagoon: { wind: 5, fetch: 6, swell: 0.3, swellPeriod: 6, depth: 2.5, sun: 48 },
    Honey: { wind: 6, swell: 0.5, viscosity: 5e-3, sun: 6 }
  };
  const KEY = 'openswell';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* storage blocked */ }
  const P = { ...DEFAULTS };
  const PLACES = { sea: 'Open sea', beach: 'Beach', rocks: 'Rocky shore' };
  P.place = PLACES[saved.place] ? saved.place : 'sea'; P.night = saved.night === true;
  for (const [k, , lo, hi] of CONTROLS) if (Number.isFinite(saved[k])) P[k] = Math.min(hi, Math.max(lo, saved[k]));
  let volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : 0.7;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...P, volume })); } catch (e) { /* fine */ } };

  // ----------------------------------------------------------------- setup
  const MAX = 9000;
  let gfx;
  try { gfx = new SeaRenderer(canvas, MAX); }
  catch (e) { console.error(e); $('nogl').hidden = false; document.body.classList.add('dead'); return; }
  const sea = new Physics.Sea(), coast = new ShoreModel.Shore(), audio = new SeaAudio();
  audio.volume = volume;
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const shore = () => P.place === 'sea' ? null : coast;
  let armed = 0; // the shore needs a moment of waves before it looks alive

  // -------------------------------------------------------------------- UI
  const inputs = {};
  let rebuild = true;
  $('sliders').innerHTML = CONTROLS.map(([k, label, lo, hi, step, , , log]) => `
    <label for="${k}">${label}<output id="${k}-out" for="${k}"></output></label>
    <input id="${k}" type="range" min="${log ? Math.log10(lo) : lo}" max="${log ? Math.log10(hi) : hi}" step="${step}">`).join('');
  $('presets').innerHTML = Object.keys(PRESETS).map(n => `<button type="button" id="p-${n}">${n}</button>`).join('');
  const choices = (id, key, list) => {
    $(id).innerHTML = list.map(([v, n]) => `<button type="button" id="${id}-${v}">${n}</button>`).join('');
    const mark = () => list.forEach(([v]) => $(`${id}-${v}`).setAttribute('aria-pressed', P[key] === v));
    list.forEach(([v]) => $(`${id}-${v}`).addEventListener('click', () => { if (P[key] !== v) { P[key] = v; mark(); changed(key); } audio.start(); soundLabel(); }));
    mark();
  };
  function changed(key) {
    if (key === 'place') { drops.length = 0; later.length = 0; view(); rebuild = true; }
    names(); save();
  }
  function names() {
    $('sun').previousElementSibling.firstChild.textContent = P.night ? 'Moon height' : 'Sun height';
  }
  choices('place', 'place', Object.entries(PLACES)); choices('time', 'night', [[false, 'Day'], [true, 'Night']]);
  function show() {
    for (const [k, , , , , , fmt, log] of CONTROLS) {
      inputs[k].value = log ? Math.log10(P[k]) : P[k];
      $(k + '-out').textContent = fmt(P[k]); inputs[k].setAttribute('aria-valuetext', fmt(P[k]));
    }
  }
  for (const [k, , , , , , fmt, log] of CONTROLS) {
    const el = inputs[k] = $(k);
    el.addEventListener('input', () => {
      P[k] = log ? 10 ** +el.value : +el.value;
      $(k + '-out').textContent = fmt(P[k]); el.setAttribute('aria-valuetext', fmt(P[k]));
      if (k !== 'sun') rebuild = true;
      save();
    });
  }
  for (const n in PRESETS) $('p-' + n).addEventListener('click', () => {
    Object.assign(P, DEFAULTS, PRESETS[n]); show(); rebuild = true; save(); audio.start(); soundLabel();
  });
  show(); names();

  const vol = $('volume'); vol.value = volume;
  function soundLabel() {
    const on = audio.ctx && volume > 0;
    $('sound').textContent = on ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', !!on);
    $('volume-out').textContent = `${Math.round(volume * 100)}%`;
  }
  function setVolume(v) { volume = v; vol.value = v; audio.setVolume(v); soundLabel(); save(); }
  vol.addEventListener('input', () => { audio.start(); setVolume(+vol.value); });
  $('sound').addEventListener('click', () => {
    if (!audio.ctx) { audio.start(); if (!volume) setVolume(0.7); } else setVolume(volume ? 0 : 0.7);
    soundLabel();
  });
  soundLabel();

  let paused = false;
  function pause(v) { paused = v; $('pause').textContent = v ? 'Play' : 'Pause'; v ? audio.suspend() : audio.resume(); }
  $('pause').addEventListener('click', () => pause(!paused));
  function panel(open) { $('panel').hidden = !open; $('settings').setAttribute('aria-expanded', open); }
  $('settings').addEventListener('click', () => panel($('panel').hidden));
  panel(innerWidth > 900);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.suspend(); else if (!paused) audio.resume();
  });

  // ---------------------------------------------------------------- camera
  const cam = { pos: [0, 4, 0], yaw: 0, pitch: -0.13, fov: 0.85, lift: 0 };
  function view() {
    const s = shore(); cam.pitch = !s ? -0.13 : P.place === 'beach' ? -0.17 : -0.24; cam.yaw = s ? (P.place === 'beach' ? 0.5 : 0.12) : 0; cam.fov = 0.85;
    if (s) { s.setPlace(P.place); armed = 9; }
  }
  // Height of whatever is on top at a point: open sea, shore water or land.
  function top(x, z) {
    const s = shore();
    if (!s) return sea.height(x, z);
    if (s.inside(x, z)) return Math.max(s.surface(x, z), s.ground(x, z));
    if (z > 0) return s.ground(x, z);
    const near = Math.max(0, Math.min(1, (z + 300) / 240));
    return sea.height(x, z) * (1 - near) + s.incoming(x, z) * near;
  }
  function pick(cx, cy) { // where the ray through a screen point meets the water
    const r = canvas.getBoundingClientRect(), m = gfx.camera(cam);
    const x = ((cx - r.left) / r.width * 2 - 1) * m.tx, y = (1 - (cy - r.top) / r.height * 2) * m.ty;
    const d = [0, 1, 2].map(i => m.F[i] + m.R[i] * x + m.U[i] * y);
    const s = shore();
    if (s) { // walk along the ray, since land may be in the way
      for (let t = 1, was = 1; t < 400; t *= 1.03) {
        const x = d[0] * t, z = d[2] * t;
        if (cam.pos[1] + d[1] * t < top(x, z)) return [x * was / t, z * was / t];
        was = t;
      }
      return null;
    }
    if (d[1] > -0.015) return null;
    let h = 0, q = null;
    for (let i = 0; i < 6; i++) {
      const t = (h - cam.pos[1]) / d[1];
      q = [cam.pos[0] + d[0] * t, cam.pos[2] + d[2] * t];
      h = Math.min(h * 0.4 + sea.height(q[0], q[1]) * 0.6, cam.pos[1] - 0.5);
    }
    return q;
  }

  // -------------------------------------------------------------- droplets
  const drops = []; // x, y, z, vx, vy, vz, size, life, age, mist
  function add(x, y, z, vx, vy, vz, size, life, mist) {
    if (drops.length < MAX) drops.push([x, y, z, vx, vy, vz, size, life, 0, mist ? 1 : 0]);
  }
  const later = [];
  function disturb(x, z, r, a, f) { const s = shore(); s && s.inside(x, z) ? s.drop(x, z, r, a, f) : sea.splash.drop(x, z, r, a, f); }
  function splash(x, z, size) {
    const s = shore();
    if (s && (s.inside(x, z) || z > 0)) {
      const d = s.depth(x, z); if (d < 0.02) return; // dry land
      size *= Math.min(1, 0.45 + d * 0.8);
    }
    const y = top(x, z), dist = Math.hypot(x, z), TAU = Math.PI * 2, rnd = Math.random;
    const g = Math.sqrt(P.gravity / G), thick = Math.min(1, 1.15 - 0.25 * (Math.log10(P.viscosity) + 6) * 0.9); // thick liquids barely spray
    const n = Math.round((500 + 900 * size) * Math.max(0.03, thick));
    for (let i = 0; i < n; i++) { // crown
      const a = rnd() * TAU, r = size * (0.45 + 0.25 * rnd()), up = (1.2 + 5.6 * rnd() ** 1.7) * Math.sqrt(size) * g, out = (0.6 + 1.7 * rnd()) * Math.sqrt(size) * g;
      const c = Math.cos(a), s = Math.sin(a);
      add(x + c * r, y + 0.05, z + s * r, c * out, up, s * out, 0.010 + 0.042 * rnd() ** 4 * size, 4);
    }
    for (let i = 0; i < 34 * size * thick; i++) { // mist
      const a = rnd() * TAU, r = size * rnd() * 0.8;
      add(x + Math.cos(a) * r, y + 0.2, z + Math.sin(a) * r, Math.cos(a) * 0.8, 1.4 + 2.6 * rnd(), Math.sin(a) * 0.8, 0.5 + 0.7 * rnd() * size, 0.7 + 0.6 * rnd(), true);
    }
    later.push([0.28 * Math.sqrt(size) / g, () => { // central jet as the crater closes
      const h = top(x, z);
      for (let i = 0; i < 260 * size * thick; i++) add(x + (rnd() - 0.5) * 0.25 * size, h, z + (rnd() - 0.5) * 0.25 * size,
        (rnd() - 0.5) * 0.7, (2 + 5.4 * rnd()) * Math.sqrt(size) * g, (rnd() - 0.5) * 0.7, 0.012 + 0.045 * rnd() ** 3 * size, 4);
    }]);
    disturb(x, z, 0.75 + 0.55 * size, 0.5 * size, 0.95 * Math.max(0.1, thick));
    audio.splash(size, dist, Math.sin(Math.atan2(x, -z) - cam.yaw));
  }

  function moveDrops(dt) {
    const wx = Math.cos(P.windDir * Math.PI / 180) * P.wind, wz = Math.sin(P.windDir * Math.PI / 180) * P.wind;
    const d = gfx.dropData; let o = 0, falls = 0;
    for (let i = drops.length - 1; i >= 0; i--) {
      const q = drops[i], mist = q[9], drag = (mist ? 1.6 : Math.min(1.5, 0.006 / q[6])) * dt;
      q[8] += dt;
      q[3] += (wx * 0.6 - q[3]) * drag; q[5] += (wz * 0.6 - q[5]) * drag; q[4] -= (P.gravity * (mist ? 0.45 : 1) + q[4] * (mist ? 1.6 : 0)) * dt;
      q[0] += q[3] * dt; q[1] += q[4] * dt; q[2] += q[5] * dt;
      let dead = q[8] > q[7];
      if (!mist && q[4] < 0 && q[1] < top(q[0], q[2])) {
        dead = true; // falling back in: the bigger drops make small rings of their own
        if (q[6] > 0.032 && falls < 3 && !shore()) { sea.splash.drop(q[0], q[2], 0.6, 0.035, 0.12); falls++; }
      }
      if (dead) { drops[i] = drops[drops.length - 1]; drops.pop(); }
    }
    for (const q of drops) {
      const f = q[8] / q[7];
      d[o++] = q[0]; d[o++] = q[1]; d[o++] = q[2]; d[o++] = q[6] * (q[9] ? 1 + f * 1.8 : 1);
      d[o++] = q[9] ? 0.30 * (1 - f) * Math.min(1, q[8] * 12) : 1; d[o++] = q[9];
    }
  }

  // Spray and sound from crests that break near the viewer.
  function visible(q) { // is a point just above the impact in sight, or behind nearer rock?
    const s = shore(), y0 = cam.pos[1], y1 = q.y + 1.6;
    for (let t = 0.1; t < 0.93; t += 0.06) if (s.ground(q.x * t, q.z * t) > y0 + (y1 - y0) * t) return false;
    return true;
  }
  function surf(dt) {
    const s = shore(), R = Math.random, g = P.gravity / G; let best = null;
    const thick = Math.max(0.05, 1 - 0.28 * (Math.log10(P.viscosity) + 6)), seen = [];
    for (const q of s.hits) { // a wave has just met rock here
      q.dist = Math.hypot(q.x, q.z); q.loud = q.power / (q.dist + 6);
      if (!best || q.loud > best.loud) best = q;
      const turn = Math.atan2(q.x, -q.z) - cam.yaw;
      if (Math.cos(turn) > 0.3 && q.dist < 50 && visible(q)) seen.push(q);
    }
    seen.sort((a, b) => b.loud - a.loud);
    for (const q of seen.slice(0, 10)) { // throw the spray where the viewer can see it
      const m = 1 / Math.max(1, Math.hypot(q.nx, q.nz)), up = (2.8 + 8.2 * q.power) * Math.sqrt(g), k = thick * (30 + 330 * q.power);
      for (let i = 0; i < k; i++) {
        const v = up * (0.25 + 0.75 * R() ** 0.8), o = 0.2 + 1.8 * R(), w = 0.8 + 1.4 * q.power;
        add(q.x + (R() - 0.5) * 0.9, q.y + R() * 0.4, q.z + (R() - 0.5) * 0.9, q.nx * m * o + (R() - 0.5) * w, v, q.nz * m * o + (R() - 0.5) * w, 0.022 + 0.085 * R() ** 4, 4);
      }
      for (let i = 0; i < thick * (3 + 26 * q.power); i++) add(q.x + (R() - 0.5), q.y + 0.2, q.z + (R() - 0.5), (R() - 0.5) * 1.6 + q.nx * 0.6, up * (0.3 + 0.75 * R()), (R() - 0.5) * 1.6 + q.nz * 0.6, 0.6 + 1.5 * R() * (0.4 + q.power), 0.9 + 0.9 * R(), true);
    }
    if (best && best.power > 0.12 && time - lastCrash > 0.45 - 0.25 * best.power) {
      lastCrash = time; audio.crash(best.power, best.dist, Math.sin(Math.atan2(best.x, -best.z) - cam.yaw));
    }
    for (let i = 0; i < Math.min(10, s.fronts.length / 25) * dt * 60; i++) { // drops torn off the breakers
      const c = s.fronts[Math.floor(R() * s.fronts.length)], x = (c % s.NX + R()) * s.DX - s.W / 2, z = s.Z0 + (Math.floor(c / s.NX) + R()) * s.DX;
      const y = s.surface(x, z); if (y < s.ground(x, z)) continue;
      for (let j = 0; j < 3; j++) add(x, y + 0.05, z, (R() - 0.5) * 0.8, 0.8 + 2 * R(), 0.8 + 1.6 * R(), 0.010 + 0.03 * R() ** 2, 3);
      if (R() < 0.25) add(x, y + 0.1, z, 0, 0.7, 0.8, 0.8, 0.9, true);
    }
  }
  let lastCrash = 0;

  function breaking(dt) {
    const c = Math.cos(P.windDir * Math.PI / 180), s = Math.sin(P.windDir * Math.PI / 180);
    for (let i = 0; i < 40 * dt * 60; i++) {
      const a = cam.yaw + (Math.random() - 0.5) * 1.6, r = 7 + 60 * Math.random();
      const x = Math.sin(a) * r, z = -Math.cos(a) * r;
      const fold = -sea.cascades[0].divergence(x, z) - sea.cascades[1].divergence(x, z);
      if (fold < 0.42) continue;
      const y = sea.height(x, z);
      for (let j = 0; j < 7; j++) add(x + Math.random() * 0.8, y + 0.1, z + Math.random() * 0.8,
        c * P.wind * 0.3 * Math.random(), 0.8 + 2 * Math.random(), s * P.wind * 0.3 * Math.random(), 0.015 + 0.035 * Math.random(), 3);
      add(x, y + 0.2, z, c * P.wind * 0.3, 0.8, s * P.wind * 0.3, 0.9, 1.1, true);
      audio.crest(r, Math.sin(a - cam.yaw));
    }
  }

  // --------------------------------------------------------------- pointer
  let grab = null;
  const sizeOf = ms => 0.7 + 1.3 * Math.min(1, ms / 900);
  canvas.addEventListener('pointerdown', e => {
    grab = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, t: performance.now(), moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
  });
  canvas.addEventListener('pointermove', e => {
    if (!grab || e.pointerId !== grab.id) return;
    const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
    if (Math.hypot(dx, dy) > 8) grab.moved = true;
    if (!grab.moved) return;
    const k = cam.fov / canvas.clientHeight;
    cam.yaw = grab.yaw - dx * k; cam.pitch = Math.max(-0.75, Math.min(0.2, grab.pitch + dy * k));
  });
  canvas.addEventListener('pointerup', e => {
    if (!grab || e.pointerId !== grab.id) return;
    const g = grab; grab = null;
    audio.start(); soundLabel();
    if (g.moved || paused) return;
    const q = pick(e.clientX, e.clientY);
    if (q && (!shore() || !shore().inside(...q) || shore().depth(...q) > 0.02) && !(shore() && q[1] > 3)) { splash(q[0], q[1], sizeOf(performance.now() - g.t)); $('hint').classList.add('gone'); }
  });
  canvas.addEventListener('pointercancel', () => { grab = null; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); cam.fov = Math.max(0.35, Math.min(1.15, cam.fov * Math.exp(e.deltaY * 0.0008)));
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); audio.start(); soundLabel(); if (paused) return;
      const a = (shore() ? 0 : cam.yaw) + (Math.random() - 0.5) * 0.5, r = (shore() ? 24 : 12) + 8 * Math.random();
      splash(Math.sin(a) * r, -Math.cos(a) * r, 0.8 + Math.random() * 0.7); $('hint').classList.add('gone');
    } else if (e.key === 'ArrowLeft') cam.yaw -= 0.08; else if (e.key === 'ArrowRight') cam.yaw += 0.08;
    else if (e.key === 'ArrowUp') cam.pitch = Math.min(0.2, cam.pitch + 0.04);
    else if (e.key === 'ArrowDown') cam.pitch = Math.max(-0.75, cam.pitch - 0.04);
    else return;
    e.preventDefault();
  });

  // ------------------------------------------------------------------ loop
  let last = performance.now(), time = 0, slow = 0, level = 0, foam = 0;
  function build() {
    sea.build(P); rebuild = false;
    if (shore()) { coast.build(P, sea.Hs, sea.Tp, Physics.waveNumber); while (armed > 0) { coast.step(1 / 30); armed -= 1 / 30; } }
    $('stats').textContent = `${shore() ? 'Offshore wave' : 'Wave'} height ${sea.Hs.toFixed(1)} m, period ${sea.Tp.toFixed(1)} s, wavelength ${sea.wavelength.toFixed(0)} m`;
  }
  function advance(dt) {
    const s = shore();
    time += dt; sea.step(dt, !!s); if (s) s.step(dt);
    for (let i = later.length - 1; i >= 0; i--) if ((later[i][0] -= dt) <= 0) later.splice(i, 1)[0][1]();
    if (s) surf(dt); else breaking(dt);
    moveDrops(dt);
    // Ride most of the wave, as a small boat would, and never go under.
    const h = sea.cascades[0].height(0, 0) + sea.cascades[1].height(0, 0) * 0.3;
    level += (h - level) * Math.min(1, dt * 3);
    if (s) cam.pos[1] = s.ground(0, 0) + (P.place === 'beach' ? 2.0 : 3.0);
    else cam.pos[1] = still.matches ? 3.6 + 1.1 * sea.Hs : Math.max(3.2 + 0.25 * sea.Hs + level * 0.9, sea.height(0, 0) + 1.5);
    foam += ((sea.cascades[0].breaking + sea.cascades[1].breaking) * 14 - foam) * 0.05;
    audio.ambience({ Hs: sea.Hs, wind: P.wind, foam, shore: !!s, surf: coast.surf, swash: coast.swash, lift: Math.max(-1, Math.min(1, level / Math.max(0.3, sea.Hs * 0.5))), t: time });
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (now - last < 12) return; // 60 updates a second is enough on fast displays
    const raw = (now - last) / 1000; last = now;
    if (rebuild) { build(); if (paused) sea.step(0); }
    if (!paused) advance(Math.min(raw, 0.05));
    if (raw > 0.024 && raw < 0.5) slow++; else slow = Math.max(0, slow - 0.5); // drop resolution on slower machines
    if (slow > 45 && gfx.scale > 0.45) { gfx.scale *= 0.8; slow = 0; }
    gfx.resize(); gfx.draw(sea, cam, P, time, drops.length, shore());
  }
  view(); build(); advance(0.02);
  requestAnimationFrame(frame);
})();
