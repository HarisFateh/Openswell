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
  const PLACES = { sea: 'Open sea', beach: 'Beach', rocks: 'Rocky shore', tank: 'Wave tank' };
  const CITIES = [ // name, latitude, longitude, time zone
    ['Athens', 37.98, 23.73, 'Europe/Athens'], ['Cape Town', -33.92, 18.42, 'Africa/Johannesburg'], ['Delhi', 28.61, 77.21, 'Asia/Kolkata'],
    ['Dubai', 25.2, 55.27, 'Asia/Dubai'], ['Helsinki', 60.17, 24.94, 'Europe/Helsinki'], ['Honolulu', 21.31, -157.86, 'Pacific/Honolulu'],
    ['Karachi', 24.86, 67.01, 'Asia/Karachi'], ['Kyiv', 50.45, 30.52, 'Europe/Kiev'], ['London', 51.51, -0.13, 'Europe/London'],
    ['Los Angeles', 34.05, -118.24, 'America/Los_Angeles'], ['Nairobi', -1.29, 36.82, 'Africa/Nairobi'], ['New York', 40.71, -74.01, 'America/New_York'],
    ['Paris', 48.86, 2.35, 'Europe/Paris'], ['Reykjavik', 64.15, -21.94, 'Atlantic/Reykjavik'], ['São Paulo', -23.55, -46.63, 'America/Sao_Paulo'],
    ['Singapore', 1.35, 103.82, 'Asia/Singapore'], ['Stockholm', 59.33, 18.07, 'Europe/Stockholm'], ['Sydney', -33.87, 151.21, 'Australia/Sydney'],
    ['Tokyo', 35.68, 139.69, 'Asia/Tokyo'], ['Tromsø', 69.65, 18.96, 'Europe/Oslo']];
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const home = (CITIES.find(c => c[3] === here || (here === 'Europe/Kyiv' && c[0] === 'Kyiv') || (here === 'Asia/Calcutta' && c[0] === 'Delhi')) || CITIES[4])[0];
  P.city = CITIES.some(c => c[0] === saved.city) || (saved.city === 'me' && Array.isArray(saved.me)) ? saved.city : home;
  P.me = Array.isArray(saved.me) && saved.me.every(Number.isFinite) ? saved.me.slice(0, 2) : null; P.names = saved.names === true;
  P.place = PLACES[saved.place] ? saved.place : 'sea'; P.night = saved.night === true;
  for (const [k, , lo, hi] of CONTROLS) if (Number.isFinite(saved[k])) P[k] = Math.min(hi, Math.max(lo, saved[k]));
  let volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : 0.7;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...P, sky: undefined, volume })); } catch (e) { /* fine */ } };

  // ----------------------------------------------------------------- setup
  const MAX = 9000;
  let gfx;
  try { gfx = new SeaRenderer(canvas, MAX); }
  catch (e) { console.error(e); $('nogl').hidden = false; document.body.classList.add('dead'); return; }
  const sea = new Physics.Sea(), coast = new ShoreModel.Shore(), audio = new SeaAudio();
  audio.volume = volume;
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  let basin = null; // the wave tank is only built when somebody opens it
  const inTank = () => P.place === 'tank';
  const shore = () => P.place === 'beach' || P.place === 'rocks' ? coast : null;
  let paused = false, armed = 0; // the shore needs a moment of waves before it looks alive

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
    if (key === 'night') { cam.pitch = Math.max(-0.75, Math.min(1.45, cam.pitch + (P.night ? 0.2 : -0.2))); }
    names(); save();
  }
  function names() {
    $('sun').hidden = $('sun').previousElementSibling.hidden = P.night; // at night the Moon is where it really is
    $('night').hidden = !P.night; refreshSky();
  }

  // ------------------------------------------------------------- night sky
  // The chosen moment, or null to follow the clock. The clock is checked against
  // the time this site's own server reports, in case the device is set wrong.
  let chosen = null, clockOff = 0, clockFrom = 'your device', skyKey = '', skyText = '';
  const spot = () => P.city === 'me' && P.me ? { lat: P.me[0], lon: P.me[1], tz: here, name: 'your location' }
    : (([name, lat, lon, tz]) => ({ name, lat, lon, tz }))(CITIES.find(c => c[0] === P.city) || CITIES[4]);
  const parts = (ms, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(ms).map(q => [q.type, q.value]));
  const asUTC = q => Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second);
  const wall = (ms, tz) => { const q = parts(ms, tz); return `${q.year}-${q.month}-${q.day}T${q.hour}:${q.minute}`; };
  function fromWall(text, tz) { // local wall-clock time at the chosen place to an instant
    const want = Date.parse(text + ':00Z'); if (!Number.isFinite(want)) return null;
    let t = want; for (let i = 0; i < 3; i++) t += want - asUTC(parts(Math.floor(t / 1000) * 1000, tz)); return t;
  }
  const say = (ms, tz, o) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', ...o }).format(ms);
  function refreshSky(force) {
    if (!P.night) return;
    const at = spot(), now = Date.now() + clockOff, live = chosen === null;
    let t = live ? now : chosen, waiting = false;
    if (live && Astro.altitude(now, at.lat, at.lon, 'Sun') > -8) { t = Astro.nextDark(Math.ceil(now / 6e5) * 6e5, at.lat, at.lon); waiting = true; }
    P.sky = Astro.sky(t, at.lat, at.lon);
    const key = `${Math.floor(t / 6e4)}|${at.lat}|${at.lon}|${live}|${clockFrom}`; if (key === skyKey && !force) return; skyKey = key;
    if (document.activeElement !== $('when')) $('when').value = wall(t, at.tz);
    $('now').setAttribute('aria-pressed', live);
    const up = P.sky.moon[1] > 0, turn = Astro.nextRise(t, at.lat, at.lon, !up), clock = { hour: '2-digit', minute: '2-digit' };
    const sunUp = Astro.altitude(t, at.lat, at.lon, 'Sun');
    const when = say(t, at.tz, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...clock });
    skyText = `Sky over ${at.name}, ${when}`;
    $('moon').textContent = `${Astro.phaseName(P.sky.age)}, ${Math.round(P.sky.lit * 100)}% lit, ` + (up ? `up now${turn ? `, sets ${say(turn, at.tz, clock)}` : ''}.` : `below the horizon${turn ? `, rises ${say(turn, at.tz, clock)}` : ''}.`);
    $('note').textContent = waiting ? (sunUp < -11 ? 'It is not dark there yet, so this is the next dark moment.' : 'It does not get fully dark there now, so this is the darkest moment ahead.')
      : live ? `Live, using the time from ${clockFrom}.` : sunUp > -4 ? 'The Sun is up at that time. The stars are drawn as if it were dark.' : 'Fixed at the time you chose.';
    stats();
  }
  $('city').innerHTML = CITIES.map(c => `<option>${c[0]}</option>`).join('') + '<option value="me">My location</option>'; $('city').value = P.city;
  $('city').addEventListener('change', () => {
    const v = $('city').value, wallNow = chosen === null ? null : wall(chosen, spot().tz);
    const go = () => { if (wallNow) chosen = fromWall(wallNow, spot().tz); refreshSky(true); save(); };
    if (v !== 'me') { P.city = v; go(); return; }
    if (!navigator.geolocation) { $('city').value = P.city; $('note').textContent = 'This browser does not share its location. Pick the nearest city.'; return; }
    $('note').textContent = 'Asking your browser for your location.';
    navigator.geolocation.getCurrentPosition(g => { // kept in this browser only, rounded to about 1 km
      P.me = [Math.round(g.coords.latitude * 100) / 100, Math.round(g.coords.longitude * 100) / 100]; P.city = 'me'; go();
    }, () => { $('city').value = P.city; $('note').textContent = 'Location was not shared. Pick the nearest city.'; }, { timeout: 15000 });
  });
  $('when').addEventListener('input', () => { const t = fromWall($('when').value, spot().tz); if (t !== null) { chosen = t; refreshSky(true); } });
  $('when').addEventListener('blur', () => refreshSky(true));
  $('now').addEventListener('click', () => { chosen = null; refreshSky(true); });
  $('names').checked = P.names; $('names').addEventListener('change', () => { P.names = $('names').checked; save(); });
  if (location.protocol.startsWith('http')) {
    const sent = Date.now();
    fetch(`${location.pathname}?clock=${sent}`, { method: 'HEAD', cache: 'no-store' }).then(r => {
      const t = Date.parse(r.headers.get('date')), got = Date.now(); if (!r.ok || !Number.isFinite(t) || got - sent > 8000) return;
      const off = t + 500 - (sent + got) / 2; clockOff = Math.abs(off) > 3000 ? off : 0; clockFrom = "this site's server"; refreshSky(true);
    }).catch(() => { /* the device clock will do */ });
  }
  setInterval(() => { if (!paused && chosen === null) refreshSky(); }, 1000);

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
    if (P.night) cam.pitch += 0.2; // more sky
    if (inTank()) { cam.pitch = 0.12; if (!basin) { basin = new NavierTank(); basin.view = { x: 14.5, y: 2.6, w: 6, h: 3.6 }; } }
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
  function slap(x, y, size) { // the tank's version of a splash
    if (x < basin.xp || x > 24) return;
    const top = basin.surface(x); if (top - basin.bed(x) < 0.05 || y < basin.bed(x) - 0.4) return;
    basin.push(x, Math.min(y, top) - 0.1, 0.35 + 0.3 * size, 2.2 + 2 * size);
    audio.splash(size * 0.8, 9, (x - basin.view.x) / basin.view.w * 0.8); $('hint').classList.add('gone');
  }
  canvas.addEventListener('pointerdown', e => {
    grab = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, vx: basin ? basin.view.x : 0, t: performance.now(), moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
  });
  canvas.addEventListener('pointermove', e => {
    if (!grab || e.pointerId !== grab.id) return;
    const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
    if (Math.hypot(dx, dy) > 8) grab.moved = true;
    if (!grab.moved) return;
    if (inTank()) { basin.view.x = grab.vx - dx / canvas.clientWidth * 2 * basin.view.w; frameTank(); return; }
    const k = cam.fov / canvas.clientHeight;
    cam.yaw = grab.yaw - dx * k; cam.pitch = Math.max(-0.75, Math.min(1.45, grab.pitch + dy * k));
  });
  canvas.addEventListener('pointerup', e => {
    if (!grab || e.pointerId !== grab.id) return;
    const g = grab; grab = null;
    audio.start(); soundLabel();
    if (g.moved || paused) return;
    if (inTank()) {
      const v = basin.view, r = canvas.getBoundingClientRect(), x = v.x + ((e.clientX - r.left) / r.width * 2 - 1) * v.w, y = v.y + (1 - (e.clientY - r.top) / r.height * 2) * v.h;
      slap(x, y, sizeOf(performance.now() - g.t)); return;
    }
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
      if (inTank()) { slap(basin.view.x + (Math.random() - 0.5) * basin.view.w, 2, 0.8 + Math.random() * 0.7); return; }
      const a = (shore() ? 0 : cam.yaw) + (Math.random() - 0.5) * 0.5, r = (shore() ? 24 : 12) + 8 * Math.random();
      splash(Math.sin(a) * r, -Math.cos(a) * r, 0.8 + Math.random() * 0.7); $('hint').classList.add('gone');
    } else if (inTank() && /^Arrow(Left|Right)$/.test(e.key)) basin.view.x += e.key === 'ArrowLeft' ? -0.6 : 0.6;
    else if (e.key === 'ArrowLeft') cam.yaw -= 0.08; else if (e.key === 'ArrowRight') cam.yaw += 0.08;
    else if (e.key === 'ArrowUp') cam.pitch = Math.min(1.45, cam.pitch + 0.04);
    else if (e.key === 'ArrowDown') cam.pitch = Math.max(-0.75, cam.pitch - 0.04);
    else return;
    e.preventDefault();
  });

  // ---------------------------------------------------- names over the sky
  const chart = $('chart'), pen = chart.getContext('2d'), POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  let drawn = false;
  const lift = d => { const v = [d[0], d[1] + 0.00029 / (Math.max(d[1], 0) + 0.04), d[2]], l = Math.hypot(...v); return v.map(c => c / l); };
  const starDirs = SkyData.named.map(n => Astro.dirOf(n[1], n[2])), conDirs = SkyData.constellations.map(n => Astro.dirOf(n[1], n[2]));
  const figures = SkyData.lines.flat().map(l => { const q = []; for (let i = 0; i < l.length; i += 2) q.push(Astro.dirOf(l[i], l[i + 1])); return q; });
  function names2D() {
    if (!P.night || !P.names) { if (drawn) { pen.clearRect(0, 0, chart.width, chart.height); drawn = false; } return; }
    const W = innerWidth, H = innerHeight, k = Math.min(devicePixelRatio || 1, 2), m = gfx.camera(cam), M = P.sky.matrix;
    if (chart.width !== Math.round(W * k) || chart.height !== Math.round(H * k)) { chart.width = Math.round(W * k); chart.height = Math.round(H * k); }
    pen.setTransform(k, 0, 0, k, 0, 0); pen.clearRect(0, 0, W, H); drawn = true;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const put = v => { const z = dot(v, m.F); return z < 0.05 ? null : [(dot(v, m.R) / z / m.tx + 1) * W / 2, (1 - dot(v, m.U) / z / m.ty) * H / 2]; };
    const real = d => lift(Astro.mul(M, d));
    pen.strokeStyle = 'rgb(150 190 230 / .38)'; pen.lineWidth = 1; pen.beginPath();
    for (const l of figures) { let was = null; for (const d of l) { const v = real(d), q = v[1] > 0.005 ? put(v) : null; if (q && was) { pen.moveTo(...was); pen.lineTo(...q); } was = q; } }
    pen.stroke(); pen.textAlign = 'center';
    const used = [], write = (text, q, dy, font, col) => { // skip a name rather than print it over another
      if (!q || q[0] < -40 || q[0] > W + 40 || q[1] < 0 || q[1] > H) return;
      pen.font = font; const w = pen.measureText(text).width / 2 + 4, x = q[0], y = q[1] + dy;
      if (used.some(b => Math.abs(b[0] - x) < b[2] + w && Math.abs(b[1] - y) < 15)) return;
      used.push([x, y, w]); pen.fillStyle = col; pen.fillText(text, x, y);
    };
    const face = getComputedStyle(document.body).fontFamily;
    if (P.sky.moon[1] > 0) write('Moon', put(lift(P.sky.moon)), 26, `600 14px ${face}`, '#fff');
    for (const p of P.sky.planets) { const v = real(p.dir); if (v[1] > 0.005) write(p.name, put(v), 20, `600 14px ${face}`, '#ffdf9e'); }
    SkyData.named.forEach((n, i) => { const v = real(starDirs[i]); if (v[1] > 0.02 && n[3] < 1 + 1.3 * (1.15 - cam.fov) / 0.8 + 0.6) write(n[0], put(v), 18, `13px ${face}`, 'rgb(255 255 255 / .85)'); });
    SkyData.constellations.forEach((n, i) => { const v = real(conDirs[i]); if (v[1] > 0.06) write(n[0], put(v), 0, `italic 14px ${face}`, 'rgb(165 205 240 / .8)'); });
    const s = P.sky.lat >= 0 ? -1 : 1; // compass points along the horizon
    POINTS.forEach((n, i) => { const a = i * Math.PI / 4; write(n, put([s * Math.sin(a), 0, -s * Math.cos(a)]), -8, `600 14px ${face}`, '#9fe3dc'); });
  }

  // ------------------------------------------------------------------ loop
  let last = performance.now(), time = 0, slow = 0, level = 0, foam = 0;
  function build() {
    if (inTank()) { // a scale model of the chosen swell: heights and times are cut down to fit 2 m of water
      const T = Math.max(1.8, Math.min(4.2, P.swellPeriod / 3)), H = Math.max(0.12, Math.min(0.85, 0.3 + 0.18 * P.swell + 0.012 * P.wind));
      basin.g = P.gravity; basin.nu = P.viscosity; basin.setWave(H, T, Physics.waveNumber(2 * Math.PI / T, { gravity: P.gravity, depth: 2 }));
    }
    sea.build(P); rebuild = false;
    if (shore()) { coast.build(P, sea.Hs, sea.Tp, Physics.waveNumber); while (armed > 0) { coast.step(1 / 30); armed -= 1 / 30; } }
    stats();
  }
  function stats() {
    if (sea.Hs === undefined) return;
    $('sky').textContent = P.night ? skyText : '';
    if (inTank()) $('stats').textContent = `Full Navier-Stokes, ${basin.n.toLocaleString('en')} particles, ${basin.wave.H.toFixed(1)} m waves every ${basin.wave.T.toFixed(1)} s`;
    else $('stats').textContent = `${shore() ? 'Offshore wave' : 'Wave'} height ${sea.Hs.toFixed(1)} m, period ${sea.Tp.toFixed(1)} s, wavelength ${sea.wavelength.toFixed(0)} m`;
  }
  function advance(dt) {
    const s = shore();
    time += dt; if (inTank()) return runTank(dt);
    sea.step(dt, !!s); if (s) s.step(dt);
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
  let roar = 0, calm = 0;
  function frameTank() { // fit the view: water a little below the middle, more width on narrow screens
    const a = canvas.clientWidth / canvas.clientHeight, v = basin.view; v.h = Math.min(12 / a, Math.max(3.4, 3.7 / a)); v.w = v.h * a;
    v.y = 2 + v.h * 0.12; v.x = Math.max(Math.min(12, v.w), Math.min(Math.max(12, 24 - v.w), v.x)); cam.yaw = (v.x - 14.5) * 0.03;
  }
  function runTank(dt) {
    const b = basin; let hit = 0;
    for (let i = b.t < 6 ? 3 : 1; i > 0; i--) { b.run(dt); hit += b.landed; } // hurry through the wait for the first waves
    b.paint(); frameTank();
    const d = gfx.dropData; let n = 0;
    for (let i = 0; i < b.n && n < MAX; i++) if (b.air[i] > 0.02) { const o = n++ * 6; d[o] = b.px[i]; d[o + 1] = b.py[i]; d[o + 2] = 0; d[o + 3] = 0.05 + 0.05 * ((i * 0.618) % 1); d[o + 4] = 1; d[o + 5] = 0; }
    b.drops = n; roar += (hit / dt / 14 - roar) * Math.min(1, dt * 6); calm -= dt;
    if (hit > 9 && calm < 0) { calm = 0.5; audio.crash(Math.min(0.8, hit / 45), 9, 0.2); }
    audio.ambience({ Hs: 0.6, wind: P.wind * 0.4, foam: 0, shore: true, surf: Math.min(14, roar), swash: Math.min(6, roar * 0.6), lift: 0, t: time });
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (now - last < 12) return; // 60 updates a second is enough on fast displays
    const raw = (now - last) / 1000; last = now;
    if (rebuild) { build(); if (paused) { if (inTank()) { basin.paint(); basin.drops = 0; frameTank(); } else sea.step(0); } }
    if (!paused) advance(Math.min(raw, 0.05));
    if (raw > 0.024 && raw < 0.5) slow++; else slow = Math.max(0, slow - 0.5); // drop resolution on slower machines
    if (slow > 45 && gfx.scale > 0.45) { gfx.scale *= 0.8; slow = 0; }
    gfx.resize(); gfx.draw(sea, cam, P, time, inTank() ? basin.drops : drops.length, shore(), inTank() ? basin : null);
    names2D();
  }
  view(); build(); advance(0.02);
  requestAnimationFrame(frame);
})();
