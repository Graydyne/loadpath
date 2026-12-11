"""Half model (symmetry plane y = 0) of a steel hemisphere R 20 on a steel block, for Cattaneo-Mindlin.

usage: python halfmodel.py <out.inp> <h_fine> <press_d> [mu] [Q]
Step 1 presses the stabiliser springs' grounded ends by press_d (mm, down), step 2 applies
P = 500 N down on the flat top, step 3 adds Q (default 50 N) in +x there plus the couple that
cancels Q's moment about the contact point (Mindlin's load acts at the contact).
"""
import math, sys
import gmsh

out_path, h_fine, press = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
mu = float(sys.argv[4]) if len(sys.argv) > 4 else 0.2
Q = float(sys.argv[5]) if len(sys.argv) > 5 else 50.0
import os
QUARTER = os.environ.get("QUARTER") == "1"
STICK = float(os.environ.get("STICK_RATIO", "100"))
X0 = 0.0 if QUARTER else -20.0
R, E, NU, P = 20.0, 210000.0, 0.3, (250.0 if QUARTER else 500.0)
if QUARTER:
    Q = 0.0

gmsh.initialize()
gmsh.option.setNumber("General.Terminal", 0)
occ = gmsh.model.occ
block = occ.addBox(X0, 0, -20, 20 - X0, 20, 20)
sph = occ.addSphere(0, 0, R, R)
cut, _ = occ.intersect([(3, sph)], [(3, occ.addBox(X0, 0, 0, 20 - X0, 20, 20))])
occ.synchronize()
vols = [v for _, v in gmsh.model.getEntities(3)]
f = gmsh.model.mesh.field
box = f.add("Box")
a_est = 0.51
f.setNumber(box, "VIn", h_fine)
f.setNumber(box, "VOut", 4.0)
f.setNumber(box, "XMin", 0 if QUARTER else -1.3 * a_est)
f.setNumber(box, "XMax", 1.3 * a_est)
f.setNumber(box, "YMin", 0)
f.setNumber(box, "YMax", 1.3 * a_est)
f.setNumber(box, "ZMin", -3 * h_fine)
f.setNumber(box, "ZMax", 3 * h_fine)
f.setNumber(box, "Thickness", 1.5)
f.setAsBackgroundMesh(box)
gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0)
gmsh.option.setNumber("Mesh.MeshSizeMax", 4.0)
gmsh.option.setNumber("Mesh.ElementOrder", 2)
gmsh.option.setNumber("Mesh.HighOrderOptimize", 0)
gmsh.model.mesh.generate(3)

tags, xyz, _ = gmsh.model.mesh.getNodes()
pos = {int(t): (xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]) for i, t in enumerate(tags)}
ids = {t: i + 1 for i, t in enumerate(sorted(pos))}
elements = []  # (body, ccx node ids)
body_of_node = {}
for b, v in enumerate(vols):
    _, etags, enodes = gmsh.model.mesh.getElements(3, v)
    nodes = enodes[0]
    for k in range(len(etags[0])):
        n = [int(x) for x in nodes[10 * k : 10 * k + 10]]
        n[8], n[9] = n[9], n[8]  # gmsh edge (3,2),(3,1) -> ccx (1,4)... order
        elements.append((b, [ids[x] for x in n]))
        for x in n:
            body_of_node[ids[x]] = b
P_ = {ids[t]: p for t, p in pos.items()}
FACES = {1: (0, 1, 2), 2: (0, 3, 1), 3: (1, 3, 2), 4: (2, 3, 0)}


def on(pred, nodes):
    return all(pred(P_[n]) for n in nodes)


def faces_where(pred, body):
    out = []
    for e, (b, n) in enumerate(elements, start=1):
        if b != body:
            continue
        for fn, c in FACES.items():
            if on(pred, [n[i] for i in c]):
                out.append((e, fn))
    return out


blk, sp = 0, 1
top_block = faces_where(lambda p: abs(p[2]) < 1e-9, blk)
curved = faces_where(lambda p: abs(math.dist(p, (0, 0, R)) - R) < 1e-6 and p[2] < R - 1e-9, sp)
top_sphere_nodes = sorted(n for n, p in P_.items() if body_of_node[n] == sp and abs(p[2] - R) < 1e-9)
base = sorted(n for n, p in P_.items() if body_of_node[n] == blk and abs(p[2] + 20) < 1e-9)
sym_block = sorted(n for n, p in P_.items() if body_of_node[n] == blk and abs(p[1]) < 1e-9)
sym_sphere = sorted(n for n, p in P_.items() if body_of_node[n] == sp and abs(p[1]) < 1e-9)
print(f"nodes {len(P_)}, elements {len(elements)}, slave faces {len(curved)}, master {len(top_block)}")

# consistent nodal weights (area shares) of the sphere's flat top: tri6 under uniform traction
top_faces = faces_where(lambda p: abs(p[2] - R) < 1e-9, sp)
weight = {}
for e, fn in top_faces:
    n = elements[e - 1][1]
    c = [n[i] for i in FACES[fn]]
    mids = {(0, 1): 4, (1, 2): 5, (0, 2): 6, (0, 3): 7, (1, 3): 8, (2, 3): 9}
    loc = FACES[fn]
    m = [n[mids[tuple(sorted((loc[i], loc[(i + 1) % 3])))]] for i in range(3)]
    a, b, cc = (P_[x] for x in c)
    area = 0.5 * math.hypot(
        *[(b[1] - a[1]) * (cc[2] - a[2]) - (b[2] - a[2]) * (cc[1] - a[1]),
          (b[2] - a[2]) * (cc[0] - a[0]) - (b[0] - a[0]) * (cc[2] - a[2]),
          (b[0] - a[0]) * (cc[1] - a[1]) - (b[1] - a[1]) * (cc[0] - a[0])]
    )
    for x in m:
        weight[x] = weight.get(x, 0) + area / 3
W = sum(weight.values())
M = Q * R  # Q's moment about the contact point, cancelled by a linear z traction
sxx = sum(w * P_[n][0] ** 2 for n, w in weight.items())

# stabiliser springs: three far-apart nodes of the sphere, k = 1e-6 E L
sph_nodes = [n for n in P_ if body_of_node[n] == sp]
first = sph_nodes[0]
far = max(sph_nodes, key=lambda n: math.dist(P_[n], P_[first]))
third = max(sph_nodes, key=lambda n: math.dist(P_[n], P_[first]) * math.dist(P_[n], P_[far]))
springs = [first, far, third]
L = math.dist((-20, 0, 0), (20, 20, 20))
k = 1e-6 * E * L
nmax = max(P_)
ground = {n: nmax + 1 + i for i, n in enumerate(springs)}
hmin = min(
    min(math.dist(P_[elements[e - 1][1][FACES[fn][i]]], P_[elements[e - 1][1][FACES[fn][(i + 1) % 3]]]) for i in range(3))
    for e, fn in top_block
)
K = 10 * E / hmin


def nset(name, ns):
    lines = [f"*NSET, NSET={name}"]
    for i in range(0, len(ns), 10):
        lines.append(", ".join(map(str, ns[i : i + 10])) + ",")
    return lines


L_ = ["*HEADING", "Cattaneo-Mindlin half model", "*NODE, NSET=NALL"]
L_ += [f"{n}, {p[0]:.12e}, {p[1]:.12e}, {p[2]:.12e}" for n, p in sorted(P_.items())]
L_ += ["*NODE, NSET=NGRD"] + [f"{ground[n]}, {P_[n][0]:.12e}, {P_[n][1]:.12e}, {P_[n][2]:.12e}" for n in springs]
L_ += ["*ELEMENT, TYPE=C3D10, ELSET=EALL"] + [f"{e}, " + ", ".join(map(str, n)) for e, (_, n) in enumerate(elements, 1)]
L_ += ["*MATERIAL, NAME=STEEL", "*ELASTIC", f"{E}, {NU}", "*SOLID SECTION, ELSET=EALL, MATERIAL=STEEL"]
eid = len(elements) + 1
for dof in (1, 2, 3):
    L_.append(f"*ELEMENT, TYPE=SPRING2, ELSET=STABD{dof}")
    for n in springs:
        L_.append(f"{eid}, {n}, {ground[n]}")
        eid += 1
    L_ += [f"*SPRING, ELSET=STABD{dof}", f"{dof}, {dof}", f"{k:.6e}"]
L_ += nset("NTOP", top_sphere_nodes) + nset("NBASE", base) + nset("NSPR", springs)
L_ += ["*SURFACE, NAME=CS, TYPE=ELEMENT"] + [f"{e}, S{fn}" for e, fn in curved]
L_ += ["*SURFACE, NAME=CM, TYPE=ELEMENT"] + [f"{e}, S{fn}" for e, fn in top_block]
L_ += ["*SURFACE INTERACTION, NAME=SI1", "*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR", f"{K:.6e}"]
L_ += ([] if mu == 0 else ["*FRICTION", f"{mu}, {K / STICK:.6e}"]) + ["*CONTACT PAIR, INTERACTION=SI1, TYPE=SURFACE TO SURFACE", "CS, CM"]
L_ += ["*BOUNDARY", "NBASE, 1, 3, 0.", "NGRD, 1, 3, 0."]
L_ += [f"{n}, 2, 2, 0." for n in sym_block + sym_sphere]
if QUARTER:
    L_ += [f"{n}, 1, 1, 0." for n, p in sorted(P_.items()) if abs(p[0]) < 1e-9]
head = ["*STEP, INC=200", "*STATIC, SOLVER=SPOOLES", "0.1, 1., 1.e-5, 0.25", "*CONTROLS, PARAMETERS=CONTACT", ", 0."]
outs = [
    "*NODE FILE, FREQUENCY=1000", "U",
    "*NODE PRINT, NSET=NTOP, FREQUENCY=1000", "U",
    "*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF",
    "*NODE PRINT, NSET=NBASE, TOTALS=ONLY, FREQUENCY=1000", "RF",
    "*CONTACT FILE, FREQUENCY=1000", "CSTR, CDIS",
    "*CONTACT PRINT, SLAVE=CS, MASTER=CM, FREQUENCY=1000", "CF",
]
L_ += head + ["*BOUNDARY", f"NGRD, 3, 3, {-press}"] + outs + ["*END STEP"]
L_ += head + ["*CLOAD"] + [f"{n}, 3, {-P * w / W:.12e}" for n, w in sorted(weight.items())] + outs + ["*END STEP"]
if Q > 0:
    L_ += head + ["*CLOAD"]
    L_ += [f"{n}, 3, {-P * w / W + M * w * P_[n][0] / sxx:.12e}" for n, w in sorted(weight.items())]
    L_ += [f"{n}, 1, {Q * w / W:.12e}" for n, w in sorted(weight.items())]
    L_ += outs + ["*END STEP"]
open(out_path, "w").write("\n".join(L_) + "\n")
gmsh.finalize()
