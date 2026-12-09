"""Generate the singularity check's test parts as deterministic STEP files (units: mm).

Run from the repo root:

    .tools/env/bin/python apps/server/test/fixtures/make_fixtures.py

Built like examples/make_parts.py: Gmsh's OpenCASCADE kernel, fixed STEP timestamp.

bored-plate.step
    Plate 100 x 40 x 8 (x [0, 100], y [-20, 20], z [0, 8]) with two 10 mm bolt bores (axis Z) at
    x = 15, y = -10 and y = 10, both ends chamfered 1 mm. With the bores fixed and the far end
    (x = 100) pushed down, the plate bends about the bores and the peak sits on a bore's edge,
    where the rigid hold meets the free surface: a support singularity.

filleted-tab.step
    Base 80 x 40 x 10 (x [0, 80], y [0, 40], z [0, 10]) with a tab 10 x 40 x 50 standing on it
    (x [35, 45], z [10, 60]) and R15 fillets where the tab meets the base. With the base's bottom
    fixed and the tab's side face pushed sideways, the tab bends and the peak sits on a fillet:
    smooth, finite, not a singularity.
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


BORE_X = 15.0
BORE_YS = (-10.0, 10.0)
BORE_RADIUS = 5.0
PLATE_THICK = 8.0
CHAMFER = 1.0


def bored_plate() -> None:
    plate = occ.addBox(0, -20, 0, 100, 40, PLATE_THICK)
    bores = [occ.addCylinder(BORE_X, y, -1, 0, 0, PLATE_THICK + 2, BORE_RADIUS) for y in BORE_YS]
    body = single_volume(occ.cut([(3, plate)], [(3, b) for b in bores])[0])
    occ.synchronize()
    reach = BORE_RADIUS + 0.1
    curves: list[int] = []
    faces: list[int] = []
    for z in (0.0, PLATE_THICK):
        (_, face), = gmsh.model.getEntitiesInBoundingBox(-0.1, -20.1, z - 0.1, 100.1, 20.1, z + 0.1, 2)
        for y in BORE_YS:
            for curve in edges_in_box(BORE_X - reach, y - reach, z - 0.1, BORE_X + reach, y + reach, z + 0.1):
                curves.append(curve)
                faces.append(face)
    occ.chamfer([body], curves, faces, [CHAMFER])


TAB_X = (35.0, 45.0)
BASE_THICK = 10.0
TAB_TOP = 60.0
TAB_FILLET = 15.0


def filleted_tab() -> None:
    base = occ.addBox(0, 0, 0, 80, 40, BASE_THICK)
    tab = occ.addBox(TAB_X[0], 0, BASE_THICK, TAB_X[1] - TAB_X[0], 40, TAB_TOP - BASE_THICK)
    body = single_volume(occ.fuse([(3, base)], [(3, tab)])[0])
    occ.synchronize()
    roots = [
        tag
        for x in TAB_X
        for tag in edges_in_box(x - 0.1, -0.1, BASE_THICK - 0.1, x + 0.1, 40.1, BASE_THICK + 0.1)
    ]
    if len(roots) != 2:
        raise RuntimeError(f"tab root edges not found: {roots}")
    occ.fillet([body], roots, [TAB_FILLET])


PARTS = {"bored-plate": bored_plate, "filleted-tab": filleted_tab}


def write_part(name: str, build) -> None:
    gmsh.model.add(name)
    build()
    occ.synchronize()
    volumes = gmsh.model.getEntities(3)
    if len(volumes) != 1:
        raise RuntimeError(f"{name}: unexpected solids {volumes}")
    path = OUT_DIR / f"{name}.step"
    gmsh.write(str(path))
    text = path.read_text()
    text = re.sub(r"(FILE_NAME\('[^']*',')[^']*(')", rf"\g<1>{FIXED_TIMESTAMP}\g<2>", text, count=1)
    # OpenCASCADE numbers the products it writes in a session; the number is not the part's.
    text = re.sub(r"Open CASCADE STEP translator 8\.0 \d+", "Open CASCADE STEP translator 8.0", text)
    path.write_text(text)
    print(f"{path.name}: volume {occ.getMass(*volumes[0]):.1f} mm^3, {len(gmsh.model.getEntities(2))} faces")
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
