"""Packs the sky catalogue into js/skydata.js. Source: d3-celestial by Olaf Frohn
(BSD-3-Clause), whose star data come from the Hipparcos-based XHIP catalogue.

  npm i d3-celestial
  python3 tools/build-sky-data.py node_modules/d3-celestial/data
"""
import base64, io, json, struct, sys
from PIL import Image, ImageDraw, ImageFilter
D = sys.argv[1]
load = lambda n: json.load(open(f'{D}/{n}.json', encoding='utf-8'))
names, out, named = load('starnames'), [], []
stars = sorted(load('stars.6')['features'], key=lambda f: f['properties']['mag'])
for f in stars:
    ra, dec = f['geometry']['coordinates']; ra %= 360; mag = f['properties']['mag']
    try: bv = float(f['properties']['bv'])
    except (TypeError, ValueError): bv = 0.6
    out.append(struct.pack('<HhBB', round(ra / 360 * 65536) % 65536, round(dec / 90 * 32767),
                           round((mag + 2) * 25), max(0, min(255, round((bv + 0.5) * 80)))))
    n = names.get(str(f['id']), {}).get('name')
    if n and mag < 2.3: named.append([n, round(ra, 3), round(dec, 3), round(mag, 2)])
lines = [[[round(v, 2) for p in l for v in p] for l in f['geometry']['coordinates']] for f in load('constellations.lines')['features']]
cons = []
for f in load('constellations')['features']:
    c = f['geometry']['coordinates']; cons.append([f['properties']['name'], round(c[0], 1), round(c[1], 1)])

# Milky Way outlines, five brightness levels, painted on a sky map (right ascension across).
S, W, H = 4, 360, 180
total = Image.new('F', (W, H), 0)
import numpy as np
acc = np.zeros((H * S, W * S), np.float32)
for f in load('mw')['features']:
    level = np.zeros((H * S, W * S), bool)
    g = f['geometry']; polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    for poly in polys:
        for ring in poly:
            un, off, last = [], 0, None
            for x, y in ring:
                if last is not None and x - last > 180: off -= 360
                if last is not None and x - last < -180: off += 360
                last = x; un.append((x + off, y))
            wrap = round((un[-1][0] - un[0][0]) / 360) if abs(un[-1][0] - un[0][0]) > 180 else 0
            if wrap: # the ring goes right round the sky: close it over the south pole
                un = [(x + 360 * wrap * k, y) for k in (-1, 0, 1) for x, y in un]; un += [(un[-1][0], -90), (un[0][0], -90)]
            m = np.zeros_like(level)
            for sh in ((0,) if wrap else (-360, 0, 360)):
                im = Image.new('1', (W * S, H * S)); ImageDraw.Draw(im).polygon([((x + sh + 180) * S, (90 - y) * S) for x, y in un], fill=1); m |= np.array(im)
            level ^= m
    acc += level
im = Image.fromarray((acc / 5 * 255).astype(np.uint8)).resize((W, H), Image.BOX)
im = Image.fromarray(np.tile(np.array(im), (1, 3))).filter(ImageFilter.GaussianBlur(1.6)).crop((W, 0, 2 * W, H))
b = io.BytesIO(); im.save(b, 'PNG', optimize=True); im.save('/tmp/mw.png')
json_ = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
open('js/skydata.js', 'w', encoding='utf-8').write(
'''/* Star catalogue for the night sky, made by tools/build-sky-data.py.
 * Positions (J2000), brightness, colours, constellation figures and Milky Way outline
 * from d3-celestial, Copyright (c) 2015 Olaf Frohn, BSD-3-Clause, see LICENSE-d3-celestial.
 * Star data there are based on the Hipparcos catalogue (XHIP). */
(function (root) {
  const data = {
    count: %d,
    stars: '%s',
    named: %s,
    constellations: %s,
    lines: %s,
    milkyWay: 'data:image/png;base64,%s'
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = data; else root.SkyData = data;
})(typeof self !== 'undefined' ? self : this);
''' % (len(out), base64.b64encode(b''.join(out)).decode(), json_(named), json_(cons), json_(lines), base64.b64encode(b.getvalue()).decode()))
print(len(out), 'stars', len(named), 'named', len(lines), 'figures')
