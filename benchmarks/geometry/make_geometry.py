"""Generate the benchmark parts as deterministic STEP files (units: mm, Z up).

Run from the repo root (or via `bun run --cwd benchmarks geometry`):

    .tools/env/bin/python benchmarks/geometry/make_geometry.py [case id ...]

Each part is written to `benchmarks/cases/<case id>/part.step`. Cases that reuse a sample part
from `examples/` (the cantilever bar and the thick cylinder) are not generated here. The STEP header timestamp is
fixed so that re-running the script produces byte-identical files.

Parts:

plate-hole-kt
    One eighth of a plate 200 x 100 x 5 with a central hole of diameter 20 (d/W = 0.2): x in
    [0, 100], y in [0, 50], z in [0, 2.5]. The faces x = 0, y = 0 and z = 0 are symmetry planes
    (z = 0 is the mid-plane of the full plate).

ss-plate-pressure
    One quarter of a square plate, span a = 200, thickness h = 5 (a/h = 40): the loaded region is
    x, y in [0, 100], z in [0, 5]. The simple support is a frictionless hinge line on the
    mid-plane under each edge: a hole of radius 1 along x = 100 (axis Y) and along y = 100
    (axis X), both at z = 2.5. The plate overhangs the hinge by 2.5 mm (to x, y = 102.5) so the
    hinge holes are inside material. The top face is split at x = 100 and y = 100 so the pressure
    can be applied to the span only. x = 0 and y = 0 are symmetry planes.

torsion-shaft
    Solid circular shaft, radius 10, length 100 along Z: z in [0, 100], axis through the origin.

thick-sphere
    One eighth of a thick-walled sphere, inner radius 50, outer radius 100, in the first octant.
    The faces x = 0, y = 0 and z = 0 are symmetry planes.

euler-buckling
    Square column 10 x 10, 250 long along X, centred on the X axis: x in [0, 250].

mh-straight-beam
    MacNeal–Harder straight cantilever, every length x 100: 600 long along X, 20 wide (Y) and
    10 deep (Z), centred on the X axis: x in [0, 600].

mh-curved-beam
    MacNeal–Harder curved cantilever, every length x 100: a quarter ring, inner radius 412, outer
    432, 10 thick (z in [-5, 5]), from the root face on y = 0 to the tip face on x = 0.

mh-twisted-beam-y (also used by mh-twisted-beam-z)
    MacNeal–Harder twisted cantilever, every length x 100: 1200 long along X, 110 wide and 32
    thick, the section turning 90° about the X axis from root (width along Y) to tip (width along
    Z). A loft through 25 sections, each turned by its share of the twist.

mh-thick-cylinder-49 (also used by mh-thick-cylinder-4999)
    MacNeal–Harder thick-walled cylinder, every length x 10: a quarter of a ring, inner radius 30,
    outer 90, a 10 mm slice (z in [0, 10]) held between two sliding faces for plane strain.

patch-test-block
    A block 10 x 8 x 6 with one corner at the origin, for the constant-stress patch test.

curved-bar-bending
    Half a thick ring, inner radius 50, outer 100, 20 thick (z in [0, 20]), y >= 0: the root
    end face on y = 0 at x > 0 and the loaded end face on y = 0 at x < 0.

free-free-beam
    Square bar 10 x 10, 300 long along X, centred on the X axis: x in [0, 300].

clamped-plate-frequency
    One quarter of a square plate, side 200, 4 thick: x, y in [0, 100], z in [0, 4]. x = 0 and
    y = 0 are symmetry planes; x = 100 and y = 100 are the clamped edges.

shoulder-fillet-kt
    One quarter of a stepped round bar along Z: diameter 20 for z in [0, 60], diameter 24 for z
    in [60, 120], joined by a shoulder fillet of radius 2 (r/d = 0.1, D/d = 1.2, so h/r = 1: the fillet
    meets the large diameter with no flat shoulder), in x, y >= 0.
"""

from __future__ import annotations

import math
import pathlib
import re
import sys

import gmsh

CASES_DIR = pathlib.Path(__file__).resolve().parent.parent / "cases"
FIXED_TIMESTAMP = "2026-01-01T00:00:00"

occ = gmsh.model.occ


def plate_hole_kt() -> None:
    plate = occ.addBox(0, 0, 0, 100, 50, 2.5)
    hole = occ.addCylinder(0, 0, -1, 0, 0, 4.5, 10)
    occ.cut([(3, plate)], [(3, hole)])


def ss_plate_pressure() -> None:
    span, overhang, h, r = 100.0, 2.5, 5.0, 1.0
    plate = occ.addBox(0, 0, 0, span + overhang, span + overhang, h)
    hinge_x = occ.addCylinder(span, -1, h / 2, 0, span + overhang + 2, 0, r)
    hinge_y = occ.addCylinder(-1, span, h / 2, span + overhang + 2, 0, 0, r)
    cut, _ = occ.cut([(3, plate)], [(3, hinge_x), (3, hinge_y)])
    # Split the top face at x = span and y = span with two thin cutting planes so the span can be
    # loaded on its own; fragment keeps one solid with the extra faces imprinted.
    cutters = [
        occ.addRectangle(span, -1, h - 1, 2, span + overhang + 2),
        occ.addRectangle(-1, span, h - 1, span + overhang + 2, 2),
    ]
    occ.rotate([(2, cutters[0])], span, 0, h - 1, 0, 1, 0, -math.pi / 2)
    occ.rotate([(2, cutters[1])], 0, span, h - 1, 1, 0, 0, math.pi / 2)
    occ.fragment(cut, [(2, c) for c in cutters])
    occ.synchronize()
    # Fragmenting splits the solid; fuse it back into one body that keeps the imprinted edges.
    volumes = gmsh.model.getEntities(3)
    surfaces = [e for e in gmsh.model.getEntities(2) if not gmsh.model.getAdjacencies(2, e[1])[0].size]
    if surfaces:
        occ.remove(surfaces, recursive=True)
    if len(volumes) > 1:
        occ.fuse(volumes[:1], volumes[1:], removeObject=True, removeTool=True)
        occ.synchronize()
        occ.removeAllDuplicates()


def torsion_shaft() -> None:
    occ.addCylinder(0, 0, 0, 0, 0, 100, 10)


def thick_sphere() -> None:
    outer = occ.addSphere(0, 0, 0, 100)
    inner = occ.addSphere(0, 0, 0, 50)
    shell, _ = occ.cut([(3, outer)], [(3, inner)])
    octant = occ.addBox(0, 0, 0, 101, 101, 101)
    occ.intersect(shell, [(3, octant)])


def calculix_beam() -> None:
    # The beam of CalculiX's beam* test decks: 1 x 1 mm section, 8 mm long along Z.
    occ.addBox(0, 0, 0, 1, 1, 8)


def quarter_annulus() -> None:
    # code_aster SSLV04 / SSLV100: a = 0.1 m, b = 0.2 m, modelled in mm; a 20 mm slice, quarter.
    outer = occ.addCylinder(0, 0, 0, 0, 0, 20, 200)
    inner = occ.addCylinder(0, 0, 0, 0, 0, 20, 100)
    ring, _ = occ.cut([(3, outer)], [(3, inner)])
    quadrant = occ.addBox(0, 0, 0, 201, 201, 20)
    occ.intersect(ring, [(3, quadrant)])


def elliptic_shaft() -> None:
    # Semi-axes 100 (x) and 50 (y), 1000 mm along Z.
    disk = occ.addDisk(0, 0, 0, 100, 50)
    occ.extrude([(2, disk)], 0, 0, 1000)


def long_beam() -> None:
    # 1 x 1 m section along X, centred on the X axis, 32 m long.
    occ.addBox(0, -500, -500, 32000, 1000, 1000)


def deep_beam() -> None:
    # 1 x 1 m section along X, centred on the X axis, 8 m long.
    occ.addBox(0, -500, -500, 8000, 1000, 1000)


def euler_column() -> None:
    # 10 x 10 mm section along X, centred on the X axis, 250 mm long.
    occ.addBox(0, -5, -5, 250, 10, 10)


def nafems_le1() -> None:
    # NAFEMS LE1: quarter of the elliptic membrane, inner (x/2000)² + (y/1000)² = 1, outer
    # (x/3250)² + (y/2750)² = 1; half of the 100 mm thickness (mid-plane at z = 0).
    outer = occ.addDisk(0, 0, 0, 3250, 2750)
    inner = occ.addDisk(0, 0, 0, 2000, 1000)
    ring, _ = occ.cut([(2, outer)], [(2, inner)])
    quadrant = occ.addRectangle(0, 0, 0, 3300, 2800)
    face, _ = occ.intersect(ring, [(2, quadrant)])
    occ.extrude(face, 0, 0, 50)


def mh_straight_beam() -> None:
    occ.addBox(0, -10, -5, 600, 20, 10)


def mh_curved_beam() -> None:
    outer = occ.addCylinder(0, 0, -5, 0, 0, 10, 432)
    inner = occ.addCylinder(0, 0, -5, 0, 0, 10, 412)
    ring, _ = occ.cut([(3, outer)], [(3, inner)])
    quadrant = occ.addBox(0, 0, -6, 440, 440, 12)
    occ.intersect(ring, [(3, quadrant)])


def mh_twisted_beam() -> None:
    length, width, thick, sections = 1200.0, 110.0, 32.0, 25
    wires = []
    for i in range(sections):
        x = length * i / (sections - 1)
        angle = (math.pi / 2) * i / (sections - 1)
        c, s = math.cos(angle), math.sin(angle)
        corners = [(-width / 2, -thick / 2), (width / 2, -thick / 2), (width / 2, thick / 2), (-width / 2, thick / 2)]
        points = [occ.addPoint(x, y * c - z * s, y * s + z * c) for y, z in corners]
        lines = [occ.addLine(points[k], points[(k + 1) % 4]) for k in range(4)]
        wires.append(occ.addWire(lines))
    occ.addThruSections(wires, makeSolid=True, makeRuled=False)


def mh_thick_cylinder() -> None:
    outer = occ.addCylinder(0, 0, 0, 0, 0, 10, 90)
    inner = occ.addCylinder(0, 0, 0, 0, 0, 10, 30)
    ring, _ = occ.cut([(3, outer)], [(3, inner)])
    quadrant = occ.addBox(0, 0, 0, 91, 91, 10)
    occ.intersect(ring, [(3, quadrant)])


def patch_test_block() -> None:
    occ.addBox(0, 0, 0, 10, 8, 6)


def curved_bar_bending() -> None:
    outer = occ.addCylinder(0, 0, 0, 0, 0, 20, 100)
    inner = occ.addCylinder(0, 0, 0, 0, 0, 20, 50)
    ring, _ = occ.cut([(3, outer)], [(3, inner)])
    half = occ.addBox(-101, 0, 0, 202, 101, 20)
    occ.intersect(ring, [(3, half)])


def free_free_beam() -> None:
    occ.addBox(0, -5, -5, 300, 10, 10)


def clamped_plate_frequency() -> None:
    occ.addBox(0, 0, 0, 100, 100, 4)


def shoulder_fillet_kt() -> None:
    # The half profile in the XZ plane (x the radius), revolved a quarter turn about Z. The step
    # h = (D - d) / 2 equals the fillet radius, so the fillet runs from tangent with the small
    # shaft (x = 10, z = 58) straight to the large shaft's surface (x = 12, z = 60).
    d, big, r, step = 20.0, 24.0, 2.0, 60.0
    pts = [
        occ.addPoint(0, 0, 0),
        occ.addPoint(d / 2, 0, 0),
        occ.addPoint(d / 2, 0, step - r),
        occ.addPoint(big / 2, 0, step),
        occ.addPoint(big / 2, 0, 2 * step),
        occ.addPoint(0, 0, 2 * step),
    ]
    centre = occ.addPoint(d / 2 + r, 0, step - r)
    curves = [
        occ.addLine(pts[0], pts[1]),
        occ.addLine(pts[1], pts[2]),
        occ.addCircleArc(pts[2], centre, pts[3]),
        occ.addLine(pts[3], pts[4]),
        occ.addLine(pts[4], pts[5]),
        occ.addLine(pts[5], pts[0]),
    ]
    face = occ.addPlaneSurface([occ.addCurveLoop(curves)])
    occ.revolve([(2, face)], 0, 0, 0, 0, 0, 1, math.pi / 2)

PARTS = {
    "plate-hole-kt": plate_hole_kt,
    "ss-plate-pressure": ss_plate_pressure,
    "torsion-shaft": torsion_shaft,
    "thick-sphere": thick_sphere,
    "ccx-beam-shear": calculix_beam,
    "ccx-beam-tension": calculix_beam,
    "code-aster-sslv04": quarter_annulus,
    "code-aster-sslv100": quarter_annulus,
    "elliptic-shaft-torsion": elliptic_shaft,
    "long-beam-self-weight": long_beam,
    "deep-beam-end-load": deep_beam,
    "nafems-le1": nafems_le1,
    "euler-buckling": euler_column,
    "mh-straight-beam": mh_straight_beam,
    "mh-curved-beam": mh_curved_beam,
    "mh-twisted-beam-y": mh_twisted_beam,
    "mh-thick-cylinder-49": mh_thick_cylinder,
    "patch-test-block": patch_test_block,
    "curved-bar-bending": curved_bar_bending,
    "free-free-beam": free_free_beam,
    "clamped-plate-frequency": clamped_plate_frequency,
    "shoulder-fillet-kt": shoulder_fillet_kt,
}


def write_part(case_id: str, build) -> None:
    gmsh.model.add(case_id)
    build()
    occ.synchronize()
    volumes = gmsh.model.getEntities(3)
    if len(volumes) != 1:
        raise RuntimeError(f"{case_id}: expected one solid, got {volumes}")
    path = CASES_DIR / case_id / "part.step"
    path.parent.mkdir(parents=True, exist_ok=True)
    gmsh.write(str(path))
    text = path.read_text()
    text = re.sub(r"(FILE_NAME\('[^']*',')[^']*(')", rf"\g<1>{FIXED_TIMESTAMP}\g<2>", text, count=1)
    path.write_text(text)
    volume = occ.getMass(*volumes[0])
    print(f"{case_id}/part.step: volume {volume:.2f} mm^3, {len(gmsh.model.getEntities(2))} faces")
    gmsh.model.remove()


def main() -> None:
    # Case ids on the command line write only those parts; none writes every part.
    wanted = sys.argv[1:] or list(PARTS)
    unknown = [w for w in wanted if w not in PARTS]
    if unknown:
        raise SystemExit(f"unknown part(s): {', '.join(unknown)}")
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        for case_id in wanted:
            write_part(case_id, PARTS[case_id])
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main()
