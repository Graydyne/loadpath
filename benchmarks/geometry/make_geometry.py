"""Generate the benchmark parts as deterministic STEP files (units: mm, Z up).

Run from the repo root (or via `bun run --cwd benchmarks geometry`):

    .tools/env/bin/python benchmarks/geometry/make_geometry.py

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
"""

from __future__ import annotations

import math
import pathlib
import re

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
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        for case_id, build in PARTS.items():
            write_part(case_id, build)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main()
