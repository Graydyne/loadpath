"""Writes the CalculiX 2.24 assembly spike decks (docs/specs/assemblies/00-foundation.md, section 6).

Run with the bundled Python: `../.tools/env/bin/python spikes/assemblies/make_decks.py` from
benchmarks/. Plain Python, no Gmsh: every body is a structured block of C3D10 tetrahedra (six per
hexahedron, Kuhn split, so neighbouring hexahedra share faces), mapped through a function so a
block can be a box or a ring sector. Mid-side nodes are mapped too, so curved faces are curved.
The decks are committed; the runner (run.ts) only reads them.
"""

import math
import os
from itertools import permutations

HERE = os.path.dirname(os.path.abspath(__file__))

# CalculiX C3D10 faces by corner positions (gentiedmpc.f ifacet): S1 1-3-2, S2 1-2-4, S3 2-3-4, S4 1-4-3.
FACES = {1: (0, 1, 2), 2: (0, 1, 3), 3: (1, 2, 3), 4: (0, 2, 3)}
# Mid-side nodes 5 to 10 sit on edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4.
EDGES = [(0, 1), (1, 2), (2, 0), (0, 3), (1, 3), (2, 3)]


def num(x):
    """Real numbers in exponent form, as Loadpath's deck writer does (always has a decimal point)."""
    return f"{x:.11e}"


class Block:
    """A structured C3D10 block: n = (nu, nv, nw) hexahedra, mapped by f(u, v, w) with u, v, w in 0..1."""

    def __init__(self, name, n, f, node0, elem0):
        self.name = name
        self.n = n
        self.f = f
        self.nodes = {}  # doubled grid point -> (id, xyz)
        self.elements = []  # (id, [10 node ids], [4 corner grid points])
        next_node = node0

        def node(g):
            nonlocal next_node
            if g not in self.nodes:
                xyz = f(*(g[d] / (2 * n[d]) for d in range(3)))
                self.nodes[g] = (next_node, xyz)
                next_node += 1
            return self.nodes[g][0]

        eid = elem0
        for i in range(n[0]):
            for j in range(n[1]):
                for k in range(n[2]):
                    for perm in permutations(range(3)):
                        c = [(i, j, k)]
                        for axis in perm:
                            p = list(c[-1])
                            p[axis] += 1
                            c.append(tuple(p))
                        corners = [c[0], c[1], c[2], c[3]]
                        xyz = [f(*(p[d] / n[d] for d in range(3))) for p in corners]
                        if volume(*xyz) < 0:
                            corners[1], corners[2] = corners[2], corners[1]
                        doubled = [tuple(2 * x for x in p) for p in corners]
                        ids = [node(g) for g in doubled]
                        for a, b in EDGES:
                            mid = tuple((doubled[a][d] + doubled[b][d]) // 2 for d in range(3))
                            ids.append(node(mid))
                        self.elements.append((eid, ids, corners))
                        eid += 1

    def on_side(self, side, g, doubled=True):
        axis, end = "uvw".index(side[0]), int(side[1])
        scale = 2 if doubled else 1
        return g[axis] == (self.n[axis] * scale if end else 0)

    def side_nodes(self, side):
        return sorted(nid for g, (nid, _) in self.nodes.items() if self.on_side(side, g))

    def side_faces(self, side):
        """(element, face number) of every element face on a side of the block."""
        out = []
        for eid, _, corners in self.elements:
            for face, idx in FACES.items():
                if all(self.on_side(side, corners[i], doubled=False) for i in idx):
                    out.append((eid, face))
        return out

    def coords(self, nid):
        for i, xyz in self.nodes.values():
            if i == nid:
                return xyz
        raise KeyError(nid)

    def node_cards(self):
        lines = ["*NODE, NSET=N" + self.name]
        for nid, xyz in sorted(self.nodes.values()):
            lines.append(f"{nid}, {num(xyz[0])}, {num(xyz[1])}, {num(xyz[2])}")
        return "\n".join(lines)

    def element_cards(self):
        lines = [f"*ELEMENT, TYPE=C3D10, ELSET=E{self.name}"]
        for eid, ids, _ in self.elements:
            lines.append(f"{eid}, " + ", ".join(str(i) for i in ids))
        return "\n".join(lines)


def volume(a, b, c, d):
    u = [b[i] - a[i] for i in range(3)]
    v = [c[i] - a[i] for i in range(3)]
    w = [d[i] - a[i] for i in range(3)]
    return (
        u[0] * (v[1] * w[2] - v[2] * w[1])
        - u[1] * (v[0] * w[2] - v[2] * w[0])
        + u[2] * (v[0] * w[1] - v[1] * w[0])
    )


def box(x0, x1, y0, y1, z0, z1):
    return lambda u, v, w: (x0 + u * (x1 - x0), y0 + v * (y1 - y0), z0 + w * (z1 - z0))


def ring(r0, r1, t0, t1, z0, z1):
    """A ring sector: u radial, v angle (radians), w axial."""

    def f(u, v, w):
        r = r0 + u * (r1 - r0)
        t = t0 + v * (t1 - t0)
        return (r * math.cos(t), r * math.sin(t), z0 + w * (z1 - z0))

    return f


def surface(name, faces):
    return "\n".join([f"*SURFACE, NAME={name}, TYPE=ELEMENT"] + [f"{e}, S{s}" for e, s in faces])


def nset(name, ids):
    lines = [f"*NSET, NSET={name}"]
    for i in range(0, len(ids), 8):
        lines.append(", ".join(str(n) for n in ids[i : i + 8]) + ",")
    return "\n".join(lines)


def dload(faces, p):
    """Pressure on element faces: positive pushes into the element, negative pulls."""
    return "\n".join(["*DLOAD"] + [f"{e}, P{s}, {num(p)}" for e, s in faces])


def material(name, e, nu):
    return f"*MATERIAL, NAME={name}\n*ELASTIC\n{num(e)}, {num(nu)}"


def solid(block, mat):
    return f"*SOLID SECTION, ELSET=E{block.name}, MATERIAL={mat}"


def write(spike, job, parts):
    folder = os.path.join(HERE, spike)
    os.makedirs(folder, exist_ok=True)
    text = "\n".join(p.strip("\n") for p in parts if p) + "\n"
    with open(os.path.join(folder, f"{job}.inp"), "w") as fh:
        fh.write(text)


def header(spike, what):
    return (
        f"** Loadpath assembly spike {spike}: {what}\n"
        "** Generated by benchmarks/spikes/assemblies/make_decks.py; units mm, N, MPa."
    )


E_STEEL, NU_STEEL = 210000.0, 0.3


# ---------------------------------------------------------------------------------------------
# tie-c3d10-gap: two bars end to end, 0.1 mm apart, non-matching meshes, tied across the gap.


def tie_decks():
    spike = "tie-c3d10-gap"
    gap = 0.1
    for job, adjust, miss in [
        ("tie_gap", True, False),
        ("tie_gap_adjust", False, False),
        ("tie_gap_miss", True, True),
    ]:
        a = Block("A", (4, 2, 2), box(0, 20, 0, 10, 0, 10), 1, 1)
        b_height = 12.0 if miss else 10.0
        b = Block("B", (5, 3, 3), box(20 + gap, 40 + gap, 0, b_height, 0, 10), 10001, 10001)
        h_slave = 20.0 / 5
        tol = gap + 0.25 * h_slave
        tie = f"*TIE, NAME=T1, POSITION TOLERANCE={num(tol)}" + (", ADJUST=NO" if adjust else "")
        what = {
            "tie_gap": "tie across a 0.1 mm gap with ADJUST=NO, bar in tension",
            "tie_gap_adjust": "the same tie without ADJUST=NO (ccx moves the slave nodes)",
            "tie_gap_miss": "slave face 2 mm wider than the master: unconnected nodes listed",
        }[job]
        parts = [
            header(spike, what),
            a.node_cards(),
            b.node_cards(),
            a.element_cards(),
            b.element_cards(),
            nset("FIXX", a.side_nodes("u0")),
            nset("SYMY", a.side_nodes("v0") + b.side_nodes("v0")),
            nset("SYMZ", a.side_nodes("w0") + b.side_nodes("w0")),
            nset("TIP", b.side_nodes("u1")),
            nset("SLAVE", b.side_nodes("u0")),
            surface("T1S", b.side_faces("u0")),
            surface("T1M", a.side_faces("u1")),
            tie,
            "T1S, T1M",
            material("STEEL", E_STEEL, NU_STEEL),
            solid(a, "STEEL"),
            solid(b, "STEEL"),
            "*BOUNDARY\nFIXX, 1, 1\nSYMY, 2, 2\nSYMZ, 3, 3",
            "*STEP\n*STATIC",
            dload(b.side_faces("u1"), -10.0),
            "*NODE PRINT, NSET=TIP\nU",
            "*NODE PRINT, NSET=FIXX, TOTALS=ONLY\nRF",
            "*NODE FILE\nU",
            "*EL FILE\nS",
            "*END STEP",
        ]
        write(spike, job, parts)


# ---------------------------------------------------------------------------------------------
# s2s-c3d10, mortar-c3d10, hard-is-linear, contact-determinism: two blocks pressed together.

PRESS = 10.0  # MPa on the top block's top face


def press_deck(
    spike,
    job,
    what,
    contact_type,
    overclosure="LINEAR",
    friction=None,
    inc=None,
    clearance=None,
    no_random_removal=False,
):
    a = Block("A", (2, 2, 2), box(0, 10, 0, 10, 0, 10), 1, 1)
    b = Block("B", (3, 3, 3), box(0, 10, 0, 10, 10, 20), 10001, 10001)
    h_slave = 10.0 / 3
    k = 10 * E_STEEL / h_slave
    behaviour = f"*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE={overclosure}"
    if overclosure == "LINEAR":
        behaviour += f"\n{num(k)}"
    fric = "" if friction is None else f"*FRICTION\n{num(friction)}, {num(k / 100)}"
    inc = inc or "0.1, 1., 1.e-5, 0.25"
    # CF is asked for every pair type: ccx refuses it for MORTAR with a warning, which the spike records
    contact_print = "*CONTACT PRINT, SLAVE=C1S, MASTER=C1M\nCF\n*CONTACT PRINT\nCSTR"
    # with a clearance, the overlap alone loads the pair: the top face is held, nothing is applied
    held = "\nTOP, 3, 3" if clearance is not None else ""
    load = "" if clearance is not None else dload(b.side_faces("w1"), PRESS)
    parts = [
        header(spike, what),
        a.node_cards(),
        b.node_cards(),
        a.element_cards(),
        b.element_cards(),
        nset("SYMX", a.side_nodes("u0") + b.side_nodes("u0")),
        nset("SYMY", a.side_nodes("v0") + b.side_nodes("v0")),
        nset("BASE", a.side_nodes("w0")),
        nset("TOP", b.side_nodes("w1")),
        surface("C1S", b.side_faces("w0")),
        surface("C1M", a.side_faces("w1")),
        "*SURFACE INTERACTION, NAME=SI1",
        behaviour,
        fric,
        f"*CONTACT PAIR, INTERACTION=SI1, TYPE={contact_type}",
        "C1S, C1M",
        "" if clearance is None else f"*CLEARANCE, MASTER=C1M, SLAVE=C1S, VALUE={num(clearance)}",
        material("STEEL", E_STEEL, NU_STEEL),
        solid(a, "STEEL"),
        solid(b, "STEEL"),
        f"*BOUNDARY\nSYMX, 1, 1\nSYMY, 2, 2\nBASE, 3, 3{held}",
        f"*STEP, INC=200\n*STATIC\n{inc}",
        # delcon, alea (blank keeps a default): alea 0 turns off the random removal of contact
        # elements after divergence (gencontelem_f2f.f)
        "*CONTROLS, PARAMETERS=CONTACT\n, 0." if no_random_removal else "",
        load,
        "*NODE PRINT, NSET=TOP\nU",
        "*NODE PRINT, NSET=BASE, TOTALS=ONLY\nRF",
        contact_print,
        "*CONTACT FILE\nCSTR, CDIS",
        "*NODE FILE\nU",
        "*EL FILE\nS",
        "*END STEP",
    ]
    write(spike, job, parts)


def press_decks():
    press_deck(
        "s2s-c3d10",
        "s2s",
        "face-to-face penalty contact, two C3D10 blocks pressed together",
        "SURFACE TO SURFACE",
    )
    press_deck(
        "mortar-c3d10",
        "mortar",
        "mortar contact, two C3D10 blocks pressed together",
        "MORTAR",
    )
    press_deck(
        "hard-is-linear",
        "hard",
        "PRESSURE-OVERCLOSURE=HARD on a face-to-face pair",
        "SURFACE TO SURFACE",
        overclosure="HARD",
    )
    press_deck(
        "contact-determinism",
        "press",
        "frictionless face-to-face contact, run twice",
        "SURFACE TO SURFACE",
    )
    press_deck(
        "contact-determinism",
        "press_friction",
        "face-to-face contact with friction and one large first increment, run twice",
        "SURFACE TO SURFACE",
        friction=0.2,
        inc="1., 1., 1.e-5, 1.",
    )
    press_deck(
        "contact-determinism",
        "press_friction_alea0",
        "the friction deck with *CONTROLS, PARAMETERS=CONTACT alea = 0 (no random removal)",
        "SURFACE TO SURFACE",
        friction=0.2,
        inc="1., 1., 1.e-5, 1.",
        no_random_removal=True,
    )


# ---------------------------------------------------------------------------------------------
# clearance-negative: a hollow shaft in a hub, quarter model, plane stress, *CLEARANCE = -delta.

FIT = {"a": 5.0, "b": 10.0, "c": 20.0, "t": 2.0, "delta": 0.02}


def shifted_ring(r0, r1, t0, t1, z0, z1, n_r, shift):
    """A ring sector whose outer element layer is stretched so the outer face sits at r1 + shift
    (the interference written into the slave face's nodes; mid-side nodes of that layer move half)."""
    base = ring(r0, r1, t0, t1, z0, z1)

    def f(u, v, w):
        x, y, z = base(u, v, w)
        extra = shift * min(1.0, max(0.0, (u - (1 - 1 / n_r)) * n_r))
        r = math.hypot(x, y)
        return (x * (r + extra) / r, y * (r + extra) / r, z)

    return f


def fit_deck(job, n_shaft, n_hub, mode):
    """mode "clearance": coincident at r = b with *CLEARANCE; "shifted": shaft face nodes at b + delta."""
    spike = "clearance-negative"
    a, b, c, t, delta = FIT["a"], FIT["b"], FIT["c"], FIT["t"], FIT["delta"]
    q = math.pi / 2
    shift = 0.0 if mode == "clearance" else delta
    shaft = Block("SHAFT", (2, n_shaft, 1), shifted_ring(a, b, 0, q, 0, t, 2, shift), 1, 1)
    hub = Block("HUB", (3, n_hub, 1), ring(b, c, 0, q, 0, t), 10001, 10001)
    h_slave = b * q / n_shaft
    k = 10 * E_STEEL / h_slave
    what = {
        "clearance": f"shaft in a hub, coincident at r = b, *CLEARANCE VALUE = -{delta}",
        "shifted": f"shaft in a hub, shaft face nodes moved out to b + {delta}, no *CLEARANCE",
    }[mode]
    parts = [
        header(spike, f"{what}; {n_shaft} and {n_hub} elements round the quarter"),
        shaft.node_cards(),
        hub.node_cards(),
        shaft.element_cards(),
        hub.element_cards(),
        # v = 0 is the y = 0 plane (theta 0), v = 1 the x = 0 plane (theta 90 degrees).
        nset("SYMY", shaft.side_nodes("v0") + hub.side_nodes("v0")),
        nset("SYMX", shaft.side_nodes("v1") + hub.side_nodes("v1")),
        nset("SYMZ", shaft.side_nodes("w0") + hub.side_nodes("w0")),
        nset("HUBIN", hub.side_nodes("u0")),
        surface("C2S", shaft.side_faces("u1")),
        surface("C2M", hub.side_faces("u0")),
        "*SURFACE INTERACTION, NAME=SI2",
        f"*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n{num(k)}",
        "*CONTACT PAIR, INTERACTION=SI2, TYPE=SURFACE TO SURFACE",
        "C2S, C2M",
        f"*CLEARANCE, MASTER=C2M, SLAVE=C2S, VALUE={num(-delta)}" if mode == "clearance" else "",
        material("STEEL", E_STEEL, NU_STEEL),
        solid(shaft, "STEEL"),
        solid(hub, "STEEL"),
        "*BOUNDARY\nSYMX, 1, 1\nSYMY, 2, 2\nSYMZ, 3, 3",
        "*STEP, INC=200\n*STATIC\n0.1, 1., 1.e-5, 0.25",
        "*NODE PRINT, NSET=HUBIN\nU",
        "*CONTACT PRINT, SLAVE=C2S, MASTER=C2M\nCF",
        "*CONTACT PRINT\nCSTR",
        "*CONTACT FILE\nCSTR, CDIS",
        "*NODE FILE\nU",
        "*EL FILE\nS",
        "*END STEP",
    ]
    write(spike, job, parts)


def fit_decks():
    fit_deck("fit", 6, 8, "clearance")
    fit_deck("fit_fine", 18, 24, "clearance")
    fit_deck("fit_shifted", 6, 8, "shifted")
    fit_deck("fit_shifted_fine", 18, 24, "shifted")
    press_deck(
        "clearance-negative",
        "flat_clearance",
        "*CLEARANCE VALUE = -0.01 between two flat C3D10 faces, both outer faces held",
        "SURFACE TO SURFACE",
        clearance=-0.01,
    )


# ---------------------------------------------------------------------------------------------
# Rigid spiders (spec 07): u_i - u_R - theta x r = 0 per face node, theta stored as the
# translations of a plain rotation node.


def spider(block, side, ref, rot, centre):
    lines = ["*EQUATION"]
    for nid in block.side_nodes(side):
        x = block.coords(nid)
        r = [x[d] - centre[d] for d in range(3)]
        # u_i,d - u_R,d - (theta x r)_d = 0; (theta x r) = (ty rz - tz ry, tz rx - tx rz, tx ry - ty rx)
        rows = [
            [(nid, 1, 1.0), (ref, 1, -1.0), (rot, 2, -r[2]), (rot, 3, r[1])],
            [(nid, 2, 1.0), (ref, 2, -1.0), (rot, 3, -r[0]), (rot, 1, r[2])],
            [(nid, 3, 1.0), (ref, 3, -1.0), (rot, 1, -r[1]), (rot, 2, r[0])],
        ]
        for row in rows:
            terms = [t for t in row if abs(t[2]) > 1e-12]
            lines.append(str(len(terms)))
            lines.append(", ".join(f"{n}, {d}, {num(c)}" for n, d, c in terms))
    return "\n".join(lines)


def node_line(nid, xyz):
    return f"{nid}, {num(xyz[0])}, {num(xyz[1])}, {num(xyz[2])}"


# spring-plain-nodes: a block held only by springs from its face spider to fixed ground nodes.

SPRING = {"ka": 1000.0, "ks": 200.0, "kt": 2.0e6, "kb": 1.0e6, "F": 100.0, "f": 100.0}


def spring_deck():
    spike = "spring-plain-nodes"
    blk = Block("BODY", (2, 2, 2), box(0, 10, 0, 10, 0, 10), 1, 1)
    r, th, g, gth = 50001, 50002, 50003, 50004
    centre = (0.0, 5.0, 5.0)
    s = 1 / math.sqrt(2)
    # node (10, 0, 5) and (10, 10, 5): corner grid nodes of the x = 10 face
    lo = next(n for n, x in blk.nodes.values() if x == (10.0, 0.0, 5.0))
    hi = next(n for n, x in blk.nodes.values() if x == (10.0, 10.0, 5.0))
    parts = [
        header(spike, "block held only by SPRING2 elements between plain spider nodes and ground"),
        blk.node_cards(),
        "*NODE, NSET=NCONN",
        node_line(r, centre),
        node_line(th, centre),
        node_line(g, (-10.0, 5.0, 5.0)),
        node_line(gth, (-10.0, 5.0, 5.0)),
        blk.element_cards(),
        spider(blk, "u0", r, th, centre),
        # local 1 along (1, 1, 0)/sqrt(2), local 2 along (-1, 1, 0)/sqrt(2)
        f"*ORIENTATION, NAME=OS1, SYSTEM=RECTANGULAR\n{num(s)}, {num(s)}, 0., {num(-s)}, {num(s)}, 0.",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1A",
        f"60001, {r}, {g}",
        "*SPRING, ELSET=ES1A, ORIENTATION=OS1",
        f"1, 1\n{num(SPRING['ka'])}",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1S2",
        f"60002, {r}, {g}",
        "*SPRING, ELSET=ES1S2, ORIENTATION=OS1",
        f"2, 2\n{num(SPRING['ks'])}",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1S3",
        f"60003, {r}, {g}",
        "*SPRING, ELSET=ES1S3, ORIENTATION=OS1",
        f"3, 3\n{num(SPRING['ks'])}",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1T",
        f"60004, {th}, {gth}",
        "*SPRING, ELSET=ES1T, ORIENTATION=OS1",
        f"1, 1\n{num(SPRING['kt'])}",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1B2",
        f"60005, {th}, {gth}",
        "*SPRING, ELSET=ES1B2, ORIENTATION=OS1",
        f"2, 2\n{num(SPRING['kb'])}",
        "*ELEMENT, TYPE=SPRING2, ELSET=ES1B3",
        f"60006, {th}, {gth}",
        "*SPRING, ELSET=ES1B3, ORIENTATION=OS1",
        f"3, 3\n{num(SPRING['kb'])}",
        material("STEEL", E_STEEL, NU_STEEL),
        solid(blk, "STEEL"),
        f"*BOUNDARY\n{g}, 1, 3\n{gth}, 1, 3",
        "*STEP\n*STATIC",
        # F along global x through the spider centre (a pull on the x = 10 face) ...
        dload(blk.side_faces("u1"), -SPRING["F"] / 100.0),
        # ... and a couple about global x: +f z at y = 10, -f z at y = 0, arm 10 mm.
        f"*CLOAD\n{hi}, 3, {num(SPRING['f'])}\n{lo}, 3, {num(-SPRING['f'])}",
        "*NODE PRINT, NSET=NCONN\nU",
        "*NODE PRINT, NSET=NCONN\nRF",
        "*NODE FILE\nU",
        "*END STEP",
    ]
    write(spike, "spring", parts)


# beam-rotation-equation and pretension-beam: a beam shank fixed at its base, a solid block on its
# tip joined by a spider whose reference and rotation nodes are tied to the beam end by *EQUATION.

BEAM = {"L": 100.0, "r": 4.0, "F": 10.0, "T": 1000.0, "e": 5.0, "blk": 10.0}

# Shank element and section. ccx 2.24 refuses B31 with SECTION=CIRC (gen3dfrom1d.f: "Please use
# quadratic elements for beams with circular cross section"); the spec's route is kept as a deck
# so the refusal stays recorded.
SHANKS = {
    "b31_circ": ("B31", "CIRC"),
    "b31_pipe": ("B31", "PIPE"),
    "b32_circ": ("B32", "CIRC"),
    "b32_circ_knot": ("B32", "CIRC"),
}

# ccx honours *EQUATION terms on a beam node's dofs 4 to 6 only when the node is a "knot"
# (gen3dmpc.f, rig(node) /= 0); otherwise they land on an expanded node's translations and the
# rotation is silently lost. A knot forms where a node is expanded more than once, for instance
# where two beam elements of different thickness meet (gen3dnor.f). A 1 mm stub of half the
# diameter, free at its far end, does that and carries no load.
STUB = {"length": 1.0, "diameter_ratio": 0.5}


def knot_stub(node, at, rad, first_node, el):
    """A free B32 stub from `at` along +x (across the shank), making beam node `node` a knot."""
    mid, end = first_node, first_node + 1
    d = 2 * rad * STUB["diameter_ratio"]
    x, y, z = at
    return [
        "*NODE, NSET=NSTUB",
        node_line(mid, (x + STUB["length"] / 2, y, z)),
        node_line(end, (x + STUB["length"], y, z)),
        f"*ELEMENT, TYPE=B32, ELSET=ESTUB{el}",
        f"{el}, {node}, {mid}, {end}",
        f"*BEAM SECTION, ELSET=ESTUB{el}, MATERIAL=BOLT88, SECTION=CIRC\n{num(d)}, {num(d)}\n0., 0., 1.",
    ]


def section_line(sec, rad):
    # CIRC: the two axis lengths (the diameter twice); PIPE: outer radius and wall (solid: t = r)
    return f"{num(2 * rad)}, {num(2 * rad)}" if sec == "CIRC" else f"{num(rad)}, {num(rad)}"


def shank(first_node, zs, el_type, el0, pre_index=None):
    """Beam nodes and elements along z through zs; segment pre_index is a B31 pretension element."""
    nodes, elements, pre = [], [], None
    nid = first_node
    ends = []
    for z in zs:
        nodes.append((nid, z))
        ends.append(nid)
        nid += 1
    eid = el0
    for i in range(len(zs) - 1):
        a, b = ends[i], ends[i + 1]
        if i == pre_index:
            pre = (eid, a, b)
        elif el_type == "B32":
            mid = nid
            nid += 1
            nodes.append((mid, (zs[i] + zs[i + 1]) / 2))
            elements.append((eid, (a, mid, b)))
        else:
            elements.append((eid, (a, b)))
        eid += 1
    return nodes, elements, pre, ends


def beam_parts(spike, what, shank_kind, pretension, cut_equations=False, knots_at_cut=False):
    L, rad = BEAM["L"], BEAM["r"]
    el_type, sec = SHANKS[shank_kind]
    blk = Block("BLOCK", (2, 2, 2), box(-5, 5, -5, 5, L, L + BEAM["blk"]), 1, 1)
    r, th = 50001, 50002
    pre_node = 50301
    if pretension:
        # split at mid-length by a 0.1 mm pretension element: ... 40, 49.95 | 50.05, 60 ...
        zs = [0, 10, 20, 30, 40, 49.95, 50.05, 60, 70, 80, 90, 100]
        nodes, elements, pre, ends = shank(50101, zs, el_type, 60001, pre_index=5)
    else:
        zs = [L * i / 10 for i in range(11)]
        nodes, elements, pre, ends = shank(50101, zs, el_type, 60001)
    base, tip = ends[0], ends[-1]
    parts = [
        header(spike, what),
        blk.node_cards(),
        "*NODE, NSET=NCONN",
        node_line(r, (0.0, 0.0, L)),
        node_line(th, (0.0, 0.0, L)),
        "*NODE, NSET=NBEAM",
        "\n".join(node_line(n, (0.0, 0.0, z)) for n, z in nodes),
        nset("NTIP", [tip]),
    ]
    if pretension:
        parts += ["*NODE, NSET=NPRE", node_line(pre_node, (0.0, 0.0, 50.0))]
    parts += [
        blk.element_cards(),
        f"*ELEMENT, TYPE={el_type}, ELSET=EBEAM",
        "\n".join(f"{e}, " + ", ".join(str(n) for n in ns) for e, ns in elements),
    ]
    if pretension:
        parts += ["*ELEMENT, TYPE=B31, ELSET=EPRE", f"{pre[0]}, {pre[1]}, {pre[2]}"]
    parts += [
        spider(blk, "w0", r, th, (0.0, 0.0, L)),
        "*EQUATION",
        # beam tip translations = R, beam tip rotations (dofs 4 to 6) = theta's translations
        "\n".join(f"2\n{tip}, {d}, 1., {r}, {d}, -1." for d in (1, 2, 3)),
        "\n".join(f"2\n{tip}, {d + 3}, 1., {th}, {d}, -1." for d in (1, 2, 3)),
    ]
    if cut_equations:
        lo, hi = pre[1], pre[2]
        parts += [
            "** Loadpath's own equations across the cut: shear (1, 2) and rotations (4 to 6)",
            "*EQUATION",
            "\n".join(f"2\n{hi}, {d}, 1., {lo}, {d}, -1." for d in (1, 2, 4, 5, 6)),
        ]
    parts += [
        material("BLOCKSTEEL", E_STEEL, NU_STEEL),
        material("BOLT88", E_STEEL, NU_STEEL),
        solid(blk, "BLOCKSTEEL"),
        f"*BEAM SECTION, ELSET=EBEAM, MATERIAL=BOLT88, SECTION={sec}\n{section_line(sec, rad)}\n1., 0., 0.",
    ]
    if shank_kind.endswith("_knot"):
        parts += knot_stub(tip, (0.0, 0.0, L), rad, 50401, 60401)
    if pretension and knots_at_cut:
        parts += knot_stub(pre[1], (0.0, 0.0, 49.95), rad, 50403, 60402)
        parts += knot_stub(pre[2], (0.0, 0.0, 50.05), rad, 50405, 60403)
    if pretension:
        # the pretension element is deleted by ccx; it needs a section a B31 accepts
        parts += [
            f"*BEAM SECTION, ELSET=EPRE, MATERIAL=BOLT88, SECTION=RECT\n{num(2 * rad)}, {num(2 * rad)}\n1., 0., 0.",
            f"*PRE-TENSION SECTION, ELEMENT={pre[0]}, NODE={pre_node}\n0., 0., 1.",
        ]
    parts.append(f"*BOUNDARY\n{base}, 1, 6")
    # block loads: lateral force F in x on its x = 5 face (line of action at z = L + e) and a
    # torque T about z from a couple on its corner nodes (+F_y at x = 5, -F_y at x = -5).
    px = next(n for n, x in blk.nodes.values() if x == (5.0, 0.0, L + 5.0))
    mx = next(n for n, x in blk.nodes.values() if x == (-5.0, 0.0, L + 5.0))
    loads = [
        dload(blk.side_faces("u1"), -BEAM["F"] / 100.0),
        f"*CLOAD\n{px}, 2, {num(BEAM['T'] / 10)}\n{mx}, 2, {num(-BEAM['T'] / 10)}",
    ]
    out = ["*NODE PRINT, NSET=NCONN\nU", "*NODE PRINT, NSET=NTIP\nU", "*NODE FILE\nU"]
    return parts, loads, out, pre_node


def beam_decks():
    spike = "beam-rotation-equation"
    for kind in SHANKS:
        el, sec = SHANKS[kind]
        what = f"{el} {sec} shank whose end dofs 4 to 6 are in *EQUATION cards, block on its tip"
        parts, loads, out, _ = beam_parts(spike, what, kind, False)
        write(spike, f"beam_{kind}", parts + ["*STEP\n*STATIC"] + loads + out + ["*END STEP"])


def pretension_decks():
    spike = "pretension-beam"
    for job, cut, knots in [
        ("pretension_shear", False, False),
        ("pretension_shear_knots", False, True),
        ("pretension_shear_knots_eq", True, True),
    ]:
        what = "B32 shank (knot at the tip) split by a B31 pretension element; lateral load and torque after FIXED"
        if knots:
            what += "; knots at the cut"
        if cut:
            what += "; Loadpath's own equations across the cut"
        parts, loads, out, pre = beam_parts(
            spike, what, "b32_circ_knot", True, cut_equations=cut, knots_at_cut=knots
        )
        steps = [
            "*STEP\n*STATIC",
            f"*BOUNDARY\n{pre}, 1, 1, 0.",
            "*END STEP",
            "*STEP\n*STATIC",
            f"*BOUNDARY, FIXED\n{pre}, 1, 1",
        ]
        write(spike, job, parts + steps + loads + out + ["*END STEP"])
    joint_deck()


# pretension-beam, joint: a bolt anchored at z = 0, clamping a block (E 70 GPa, nu 0) through a
# spider on its top face. Step 1 preload F0; step 2 FIXED and an external separating load P.

JOINT = {"E": 70000.0, "side": 20.0, "H": 20.0, "F0": 10000.0, "P": 5000.0, "r": 4.0, "cut": 0.1}


def joint_deck():
    for job, knots in [("pretension_joint", True), ("pretension_joint_noknots", False)]:
        joint_variant(job, knots)


def joint_variant(job, knots_at_cut):
    spike = "pretension-beam"
    s, H, rad = JOINT["side"], JOINT["H"], JOINT["r"]
    blk = Block("JOINT", (2, 2, 2), box(-s / 2, s / 2, -s / 2, s / 2, 0, H), 1, 1)
    r, th, pre = 50001, 50002, 50301
    half = (H - JOINT["cut"]) / 2
    nodes, elements, pre_el, ends = shank(
        50101, [0.0, half, half + JOINT["cut"], H], "B32", 60001, pre_index=1
    )
    anchor, head = ends[0], ends[-1]
    corner = next(n for n, x in blk.nodes.values() if x == (-s / 2, -s / 2, 0.0))
    other = next(n for n, x in blk.nodes.values() if x == (s / 2, -s / 2, 0.0))
    parts = [
        header(
            spike,
            "bolt preload through a pretension element, then an external load"
            + ("" if knots_at_cut else "; no knots at the cut"),
        ),
        blk.node_cards(),
        "*NODE, NSET=NCONN",
        node_line(r, (0.0, 0.0, H)),
        node_line(th, (0.0, 0.0, H)),
        "*NODE, NSET=NBOLT",
        "\n".join(node_line(n, (0.0, 0.0, z)) for n, z in nodes),
        "*NODE, NSET=NPRE",
        node_line(pre, (0.0, 0.0, H / 2)),
        blk.element_cards(),
        "*ELEMENT, TYPE=B32, ELSET=EBOLT",
        "\n".join(f"{e}, " + ", ".join(str(n) for n in ns) for e, ns in elements),
        "*ELEMENT, TYPE=B31, ELSET=EPRE",
        f"{pre_el[0]}, {pre_el[1]}, {pre_el[2]}",
        spider(blk, "w1", r, th, (0.0, 0.0, H)),
        "*EQUATION",
        "\n".join(f"2\n{head}, {d}, 1., {r}, {d}, -1." for d in (1, 2, 3)),
        "\n".join(f"2\n{head}, {d + 3}, 1., {th}, {d}, -1." for d in (1, 2, 3)),
        nset("BASE", blk.side_nodes("w0")),
        nset("ANCHOR", [anchor]),
        material("ALU", JOINT["E"], 0.0),
        material("BOLT88", E_STEEL, NU_STEEL),
        solid(blk, "ALU"),
        f"*BEAM SECTION, ELSET=EBOLT, MATERIAL=BOLT88, SECTION=CIRC\n{section_line('CIRC', rad)}\n1., 0., 0.",
        f"*BEAM SECTION, ELSET=EPRE, MATERIAL=BOLT88, SECTION=RECT\n{num(2 * rad)}, {num(2 * rad)}\n1., 0., 0.",
        f"*PRE-TENSION SECTION, ELEMENT={pre_el[0]}, NODE={pre}\n0., 0., 1.",
        *knot_stub(head, (0.0, 0.0, H), rad, 50401, 60401),
        *(knot_stub(pre_el[1], (0.0, 0.0, half), rad, 50403, 60402) if knots_at_cut else []),
        *(
            knot_stub(pre_el[2], (0.0, 0.0, half + JOINT["cut"]), rad, 50405, 60403)
            if knots_at_cut
            else []
        ),
        f"*BOUNDARY\nBASE, 3, 3\n{corner}, 1, 2\n{other}, 2, 2\n{anchor}, 1, 6",
        "*STEP\n*STATIC",
        f"*CLOAD\n{pre}, 1, {num(JOINT['F0'])}",
        "*NODE PRINT, NSET=BASE, TOTALS=ONLY\nRF",
        "*NODE PRINT, NSET=ANCHOR\nRF",
        "*END STEP",
        "*STEP\n*STATIC",
        f"*BOUNDARY, FIXED\n{pre}, 1, 1",
        f"*CLOAD, OP=NEW\n{r}, 3, {num(JOINT['P'])}",
        "*NODE PRINT, NSET=BASE, TOTALS=ONLY\nRF",
        "*NODE PRINT, NSET=ANCHOR\nRF",
        "*END STEP",
    ]
    write(spike, job, parts)


if __name__ == "__main__":
    tie_decks()
    press_decks()
    fit_decks()
    spring_deck()
    beam_decks()
    pretension_decks()
