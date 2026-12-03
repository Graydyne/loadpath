"""Generate the Loadpath sample parts as deterministic STEP files (units: mm).

Run from the repo root:

    .tools/env/bin/python examples/make_parts.py

Every part is built with the Gmsh OpenCASCADE kernel. The STEP header timestamp is replaced with a
fixed value so that re-running the script produces byte-identical files.

Parts (coordinates in mm, Z up):

cantilever.step
    Bar 100 x 10 x 10. x in [0, 100], y in [-5, 5], z in [-5, 5]. The root face is x = 0, the tip
    face is x = 100. Used for the Euler-Bernoulli / Timoshenko deflection check.

plate-with-hole.step
    Plate 200 x 100 x 5 with a central hole of diameter 20. x in [-100, 100], y in [-50, 50],
    z in [0, 5], hole axis = Z through the origin. d/W = 0.2, so the finite-width stress
    concentration factor (Heywood) is Kt,net = 2 + (1 - d/W)^3 = 2.512, i.e.
    Kt,gross = Kt,net / (1 - d/W) = 3.14 referred to the gross-section stress F / (W t).
    The plate is 5 hole diameters long on each side, so the end load is uniform at the hole.

l-bracket.step
    L bracket, 5 mm thick, 60 wide (x). Base: x [0, 60], y [0, 40], z [0, 5] with two mount holes of
    diameter 6.5 at (15, 25) and (45, 25), axis Z. Upright: x [0, 60], y [0, 5], z [0, 30] with a
    load hole of diameter 8 at (x 30, z 20), axis Y. The inside corner (line y = 5, z = 5) is sharp,
    so its peak stress is a singularity that grows with mesh refinement.

l-bracket-fillet.step
    The same bracket with a 5 mm fillet on the inside corner.

thick-cylinder.step
    Quarter of a thick-walled cylinder for the Lame check: inner radius 50, outer radius 100,
    length 20 along Z (z in [0, 20]), occupying the first quadrant (x >= 0, y >= 0). The faces
    x = 0 and y = 0 are symmetry planes.

hook.step
    Wall hook for a 3D print (PLA): a back plate 30 x 5 x 60 (x [0, 30], y [0, 5], z [0, 60]) with
    two screw holes of diameter 4.5 (axis Y) at z = 15 and z = 45, an arm
    30 x 40 x 6 (y [0, 40], z [0, 6]) and a lip 30 x 5 x 20 at the arm tip (y [35, 40],
    z [0, 20]). Inside corners have 3 mm fillets. Hang a load on the arm top face.
"""

from __future__ import annotations

import pathlib
import re

import gmsh

OUT_DIR = pathlib.Path(__file__).resolve().parent
FIXED_TIMESTAMP = "2026-01-01T00:00:00"

occ = gmsh.model.occ


def edges_in_box(xmin: float, ymin: float, zmin: float, xmax: float, ymax: float, zmax: float) -> list[int]:
    return [tag for _, tag in gmsh.model.getEntitiesInBoundingBox(xmin, ymin, zmin, xmax, ymax, zmax, 1)]


def single_volume(dimtags: list[tuple[int, int]]) -> int:
    volumes = [tag for dim, tag in dimtags if dim == 3]
    if len(volumes) != 1:
        raise RuntimeError(f"expected one volume, got {volumes}")
    return volumes[0]


def cantilever() -> None:
    occ.addBox(0, -5, -5, 100, 10, 10)


def plate_with_hole() -> None:
    plate = occ.addBox(-100, -50, 0, 200, 100, 5)
    hole = occ.addCylinder(0, 0, -1, 0, 0, 7, 10)
    occ.cut([(3, plate)], [(3, hole)])


def l_bracket_volume() -> int:
    base = occ.addBox(0, 0, 0, 60, 40, 5)
    upright = occ.addBox(0, 0, 0, 60, 5, 30)
    fused, _ = occ.fuse([(3, base)], [(3, upright)])
    body = single_volume(fused)
    holes = [
        occ.addCylinder(15, 25, -1, 0, 0, 7, 6.5 / 2),
        occ.addCylinder(45, 25, -1, 0, 0, 7, 6.5 / 2),
        occ.addCylinder(30, -1, 20, 0, 7, 0, 8 / 2),
    ]
    cut, _ = occ.cut([(3, body)], [(3, h) for h in holes])
    return single_volume(cut)


def l_bracket() -> None:
    l_bracket_volume()


def l_bracket_fillet() -> None:
    body = l_bracket_volume()
    occ.synchronize()
    corner = edges_in_box(-1, 4.9, 4.9, 61, 5.1, 5.1)
    if len(corner) != 1:
        raise RuntimeError(f"inside corner edge not found uniquely: {corner}")
    occ.fillet([body], corner, [5.0])


def thick_cylinder() -> None:
    outer = occ.addCylinder(0, 0, 0, 0, 0, 20, 100, angle=3.141592653589793 / 2)
    inner = occ.addCylinder(0, 0, -1, 0, 0, 22, 50, angle=3.141592653589793 / 2)
    occ.cut([(3, outer)], [(3, inner)])


def hook() -> None:
    back = occ.addBox(0, 0, 0, 30, 5, 60)
    arm = occ.addBox(0, 0, 0, 30, 40, 6)
    lip = occ.addBox(0, 35, 0, 30, 5, 20)
    fused, _ = occ.fuse([(3, back)], [(3, arm), (3, lip)])
    body = single_volume(fused)
    occ.synchronize()
    inside_corners = edges_in_box(-1, 4.9, 5.9, 31, 5.1, 6.1) + edges_in_box(-1, 34.9, 5.9, 31, 35.1, 6.1)
    if len(inside_corners) != 2:
        raise RuntimeError(f"hook inside corners not found: {inside_corners}")
    filleted = occ.fillet([body], inside_corners, [3.0])
    body = single_volume(filleted)
    holes = [occ.addCylinder(15, -1, z, 0, 7, 0, 4.5 / 2) for z in (15, 45)]
    occ.cut([(3, body)], [(3, h) for h in holes])


PARTS = {
    "cantilever": cantilever,
    "plate-with-hole": plate_with_hole,
    "l-bracket": l_bracket,
    "l-bracket-fillet": l_bracket_fillet,
    "thick-cylinder": thick_cylinder,
    "hook": hook,
}


def write_part(name: str, build) -> None:
    gmsh.model.add(name)
    build()
    occ.synchronize()
    volumes = gmsh.model.getEntities(3)
    if len(volumes) != 1:
        raise RuntimeError(f"{name}: expected one solid, got {volumes}")
    path = OUT_DIR / f"{name}.step"
    gmsh.write(str(path))
    text = path.read_text()
    text = re.sub(r"(FILE_NAME\('[^']*',')[^']*(')", rf"\g<1>{FIXED_TIMESTAMP}\g<2>", text, count=1)
    path.write_text(text)
    volume = occ.getMass(*volumes[0])
    print(f"{path.name}: volume {volume:.1f} mm^3, {len(gmsh.model.getEntities(2))} faces")
    gmsh.model.remove()


def main() -> None:
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        for name, build in PARTS.items():
            write_part(name, build)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main()
