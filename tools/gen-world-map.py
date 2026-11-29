"""Generate repo/world-map.js: the land outline used by NF.worldMap().

Source: Natural Earth 1:110m land (public domain).
Projection: equirectangular, 720x360 (matches W/H in adv-globalping.js).
The geometry is embedded so the map needs no network fetch at runtime.

Usage:
    curl -fsSL -o /tmp/land.geojson \
      https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson
    python3 tools/gen-world-map.py
"""

import json
import math
import os

W, H = 720.0, 360.0
TOL = 0.45          # simplification tolerance in pixels
MIN_AREA = 2.5      # drop specks smaller than this (px^2)
SRC = '/tmp/land.geojson'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'world-map.js')


def proj(lon, lat):
    return ((lon + 180.0) / 360.0 * W, (90.0 - lat) / 180.0 * H)


def rdp(pts, tol):
    """Iterative Ramer-Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-9
        worst, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / norm
            if d > worst:
                worst, idx = d, i
        if worst > tol:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(pts, keep) if k]


def rdp_ring(pts, tol):
    """RDP for a closed ring.

    A ring whose first and last point are identical gives the simplifier a
    zero-length baseline, so every point measures as distance 0 and the whole
    ring collapses to two points. Drop the duplicate closing point, simplify
    the open chain, then close it again.
    """
    if len(pts) < 4:
        return pts
    if pts[0] == pts[-1]:
        core = rdp(pts[:-1], tol)
        return core + [core[0]]
    return rdp(pts, tol)


def ring_area(pts):
    s = 0.0
    for i in range(len(pts) - 1):
        x1, y1 = pts[i]
        x2, y2 = pts[i + 1]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def split_antimeridian(ring):
    """Split a lon/lat ring where it jumps across +/-180."""
    out, cur = [], [ring[0]]
    for prev, pt in zip(ring, ring[1:]):
        if abs(pt[0] - prev[0]) > 180.0:
            out.append(cur)
            cur = [pt]
        else:
            cur.append(pt)
    out.append(cur)
    return [r for r in out if len(r) >= 3]


def unwrap(ring):
    """Unwrap longitudes so a ring never jumps across the antimeridian."""
    acc = ring[0][0]
    pts = [(acc, ring[0][1])]
    for lon, lat in ring[1:]:
        cur = ((acc + 180.0) % 360.0) - 180.0
        d = lon - cur
        if d > 180.0:
            d -= 360.0
        elif d < -180.0:
            d += 360.0
        acc += d
        pts.append((acc, lat))
    return pts


def clip_ring(pts):
    """Clip an unwrapped ring to [-180,180]; may return two closed rings."""
    clipped, cur = [], []
    prev = None
    for lon, lat in pts:
        if prev is not None:
            plon, plat = prev
            crossed_left = (plon < -180.0) != (lon < -180.0)
            crossed_right = (plon > 180.0) != (lon > 180.0)
            if crossed_left or crossed_right:
                edge = -180.0 if (lon < -180.0 or plon < -180.0) else 180.0
                t = (edge - plon) / (lon - plon) if lon != plon else 0.0
                latc = plat + t * (lat - plat)
                cur.append((edge, latc))
                clipped.append(cur)
                cur = [(edge, latc)]
        cur.append((max(-180.0, min(180.0, lon)), lat))
        prev = (lon, lat)
    clipped.append(cur)
    return [r for r in clipped if len(r) >= 3]


def main():
    data = json.load(open(SRC))
    rings = []
    for feat in data['features']:
        geom = feat.get('geometry')
        if not geom:
            continue
        polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
        for poly in polys:
            for ring in poly:
                rings.append([(float(pt[0]), float(pt[1])) for pt in ring])

    paths, points = [], 0
    for ring in rings:
        for part in split_antimeridian(ring):
            for piece in clip_ring(unwrap(part)):
                px = rdp_ring([proj(lon, lat) for lon, lat in piece], TOL)
                if len(px) < 3 or ring_area(px) < MIN_AREA:
                    continue
                points += len(px)
                paths.append('M' + ' L'.join('%.1f %.1f' % (x, y) for x, y in px) + 'Z')

    path = ''.join(paths)
    header = (
        '/* NETFORGE - world land outline for the Globalping map.\n'
        '   Generated from Natural Earth 1:110m land (public domain), projected to the\n'
        '   720x360 equirectangular canvas used by NF.worldMap() and simplified to %.2f px.\n'
        '   Regenerate with tools/gen-world-map.py; do not edit the path by hand. */\n'
    ) % TOL
    body = "(function () {\n  'use strict';\n  window.NF_WORLD_PATH = '" + path + "';\n})();\n"
    with open(OUT, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(header + body)
    print('rings=%d points=%d path=%d bytes -> %s' % (len(paths), points, len(path), OUT))


if __name__ == '__main__':
    main()
