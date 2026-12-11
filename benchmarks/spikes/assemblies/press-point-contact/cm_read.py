"""Stick radius of a Cattaneo-Mindlin run: from the last CONTACT block of the .frd.

usage: python3 cm_read.py <run dir> [mu]
A pressed slave node sticks when its shear traction is below mu times its pressure; the stick
radius c is where the share of sticking nodes, in rings, falls through one half.
"""
import math, sys, re

d = sys.argv[1]
mu = float(sys.argv[2]) if len(sys.argv) > 2 else 0.2
nodes, sec = {}, ""
for l in open(f"{d}/job.inp"):
    if l.startswith("*"):
        sec = l
        continue
    if sec.startswith("*NODE, NSET=NALL"):
        p = l.split(",")
        nodes[int(p[0])] = tuple(map(float, p[1:]))
blocks, cur, inside = [], None, False
for line in open(f"{d}/job.frd"):
    if line.startswith(" -4"):
        inside = line[3:].split()[0] == "CONTACT"
        if inside:
            cur = {}
            blocks.append(cur)
        continue
    if line.startswith(" -3"):
        inside = False
        continue
    if inside and line.startswith(" -1"):
        n = int(line[3:13])
        cur[n] = [float(line[13 + 12 * k : 25 + 12 * k].replace("E", "e")) for k in range(6)]
last = blocks[-1]
rows = []
for n, v in last.items():
    p = v[3]
    if p <= 0:
        continue
    x, y, z = nodes[n]
    r = math.hypot(x, y)
    rows.append((r, math.hypot(v[4], v[5]) / (mu * p), p))
rows.sort()
a = max(r for r, _, _ in rows)
print(f"pressed nodes {len(rows)}, contact radius (outermost pressed node) {a:.4f} mm")
bins = 20
edges = [a * k / bins for k in range(bins + 1)]
c = None
prev = None
for k in range(bins):
    ring = [q for r, q, _ in rows if edges[k] <= r < edges[k + 1]]
    if not ring:
        continue
    stick = sum(1 for q in ring if q < 0.95) / len(ring)
    mid = 0.5 * (edges[k] + edges[k + 1])
    print(f"  r {mid:.3f}: {len(ring):3d} nodes, sticking {stick:.2f}, mean tau/(mu p) {sum(ring) / len(ring):.3f}")
    if prev is not None and c is None and prev[1] >= 0.5 > stick:
        c = prev[0] + (0.5 - prev[1]) * (mid - prev[0]) / (stick - prev[1])
    prev = (mid, stick)
F, R, E, nu, Q = 1000, 20, 210000, 0.3, 100
Es = E / (2 * (1 - nu**2))
ah = (3 * F * R / (4 * Es)) ** (1 / 3)
ch = ah * (1 - Q / (mu * F)) ** (1 / 3)
print(f"Hertz a {ah:.4f}, Mindlin c {ch:.4f}; model c {c}")
