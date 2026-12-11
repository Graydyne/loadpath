"""Rewrite the product deck's contact surfaces as the faces that actually face each other.

usage: python3 repair.py <in.inp> <out.inp>
Slave: the sphere's (EM2) curved boundary faces; master: the block's (EM1) top faces at z = 0.
Also prints which planes the product's own C1S and C1M faces lie in.
"""
import math, sys, re
from collections import Counter

src, dst = sys.argv[1], sys.argv[2]
L = open(src).read().split("\n")
nodes, els, sec, sets, cur = {}, {}, "", {}, None
for l in L:
    if l.startswith("*"):
        sec = l
        m = re.match(r"\*(?:ELSET|SURFACE), (?:ELSET|NAME)=(\w+)", l)
        cur = m.group(1) if m else None
        if cur:
            sets[cur] = []
        continue
    if not l.strip():
        continue
    if sec.startswith("*NODE, NSET=NALL"):
        p = l.split(",")
        nodes[int(p[0])] = tuple(map(float, p[1:]))
    elif sec.startswith("*ELEMENT, TYPE=C3D10"):
        p = list(map(int, l.split(",")))
        els[p[0]] = p[1:]
    elif cur:
        sets[cur] += [w.strip() for w in l.split(",") if w.strip()]
F = {1: (0, 1, 2), 2: (0, 3, 1), 3: (1, 3, 2), 4: (2, 3, 0)}


def plane(ps):
    for k, name in ((0, "x"), (1, "y"), (2, "z")):
        if max(abs(p[k] - ps[0][k]) for p in ps) < 1e-9:
            return f"{name}={ps[0][k]:g}"
    if all(abs(math.dist(p, (0, 0, 20)) - 20) < 1e-4 for p in ps):
        return "sphere"
    return "other"


for s in ("C1S", "C1M"):
    items = sets[s]
    c = Counter()
    for i in range(0, len(items), 2):
        e, f = int(items[i]), int(items[i + 1][1:])
        c[plane([nodes[els[e][k]] for k in F[f]])] += 1
    print("product", s, dict(c))

body = {}
for name in ("EM1", "EM2"):
    for e in sets[name]:
        body[int(e)] = name
count = Counter()
for e, ns in els.items():
    for f, c in F.items():
        count[frozenset(ns[k] for k in c)] += 1
slave, master = [], []
for e, ns in els.items():
    for f, c in F.items():
        key = frozenset(ns[k] for k in c)
        if count[key] != 1:
            continue
        ps = [nodes[ns[k]] for k in c]
        where = plane(ps)
        if body[e] == "EM2" and where == "sphere":
            slave.append((e, f))
        elif body[e] == "EM1" and where == "z=0":
            master.append((e, f))
print("repaired: slave", len(slave), "master", len(master))
out, skip = [], None
for l in L:
    if l.startswith("*SURFACE, NAME=C1S"):
        out.append(l)
        out += [f"{e}, S{f}" for e, f in slave]
        skip = True
        continue
    if l.startswith("*SURFACE, NAME=C1M"):
        out.append(l)
        out += [f"{e}, S{f}" for e, f in master]
        skip = True
        continue
    if skip and l.startswith("*"):
        skip = False
    if skip:
        continue
    out.append(l)
open(dst, "w").write("\n".join(out))
