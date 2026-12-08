"""Generate the mesher's synthetic test parts as deterministic STEP files (units: mm).

Run from the repo root:

    .tools/env/bin/python packages/mesher-gmsh/test/fixtures/make_fixtures.py

Each part reproduces, in a few kilobytes, a way real CAD (the SimJEB brackets) broke the analysis
mesher. Built like examples/make_parts.py: Gmsh's OpenCASCADE kernel, fixed STEP timestamp.

cone-tip.step
    A cone of base radius 10 and height 20 along Z, closing to a sharp tip at (0, 0, 20). Its
    curvature grows without bound towards the tip, so curvature sizing asked for elements that
    shrink to nothing there and the 2D mesher never finished.

mixed-fillets.step
    Box 40 x 30 x 20 with its 12 edges filleted alternately at 0.3 and 3 mm. Where the two radii
    meet, OpenCASCADE builds B-spline corner blends whose curvature is singular at a corner (above
    10^7 per mm), as on SimJEB bracket 339; the 1D mesher never finished.

tiny-hole.step
    Plate 120 x 80 x 10 with one 1 mm through hole at its centre. The automatic mesh used to shrink
    the whole part to half the hole's diameter (0.5 mm, a million elements), as a 3 mm hole did to
    SimJEB brackets 0 and 185; the hole alone should be refined.

thin-plate.step
    Plate 80 x 60 x 2.5. Sized from its bounding box alone (diagonal / 40 = 2.5 mm) it gets one
    element through its thickness; its two large faces should be refined to half the thickness.

cube.step
    A 10 mm cube, written in mm. The step-units test rewrites its length unit entity as metres
    and inches to check the unit a file declares and the lengths read in another unit.

open-shell.step
    Block 40 x 30 x 20 with a 10 mm through hole, written as its 7 faces with no solid, and the top
    face lifted 0.2 um off the rest, as SimJEB bracket 124 is a shell with micron gaps and no
    solid. Import must sew it into a solid of 22,429 mm3.

crossing.step
    Block 40 x 30 x 4 whose top is a filled surface pulled through the bottom face (to z = -3 at
    the centre): a solid whose faces pass through each other, which import must report.
"""

from __future__ import annotations

import pathlib
import math
import re

import gmsh

OUT_DIR = pathlib.Path(__file__).resolve().parent
FIXED_TIMESTAMP = "2026-01-01T00:00:00"

occ = gmsh.model.occ


def cone_tip() -> None:
    occ.addCone(0, 0, 0, 0, 0, 20, 10, 0)


def mixed_fillets() -> None:
    box = occ.addBox(0, 0, 0, 40, 30, 20)
    occ.synchronize()
    edges = [tag for _, tag in gmsh.model.getEntities(1)]
    occ.fillet([box], edges, [0.3 if i % 2 else 3.0 for i in range(len(edges))])


def tiny_hole() -> None:
    plate = occ.addBox(0, 0, 0, 120, 80, 10)
    hole = occ.addCylinder(60, 40, -1, 0, 0, 12, 0.5)
    occ.cut([(3, plate)], [(3, hole)])


def cube() -> None:
    occ.addBox(0, 0, 0, 10, 10, 10)


def thin_plate() -> None:
    occ.addBox(0, 0, 0, 80, 60, 2.5)


def open_shell() -> None:
    block = occ.addBox(0, 0, 0, 40, 30, 20)
    hole = occ.addCylinder(20, 15, -1, 0, 0, 22, 5)
    occ.cut([(3, block)], [(3, hole)])
    occ.synchronize()
    (volume,) = gmsh.model.getEntities(3)
    faces = [tag for _, tag in gmsh.model.getBoundary([volume], oriented=False)]
    occ.remove([volume])
    top = next(f for f in faces if abs(occ.getCenterOfMass(2, f)[2] - 20) < 1e-6)
    occ.translate([(2, top)], 0, 0, 2e-4)


def crossing() -> None:
    length, width, height = 40, 30, 4

    def ring(z: float) -> list[int]:
        return [occ.addPoint(x, y, z) for x, y in ((0, 0), (length, 0), (length, width), (0, width))]

    def lines(points: list[int]) -> list[int]:
        return [occ.addLine(points[i], points[(i + 1) % 4]) for i in range(4)]

    low, high = ring(0), ring(height)
    bottom_edges, top_edges = lines(low), lines(high)
    risers = [occ.addLine(low[i], high[i]) for i in range(4)]
    bottom = occ.addPlaneSurface([occ.addCurveLoop(bottom_edges)])
    sides = [
        occ.addPlaneSurface([occ.addCurveLoop([bottom_edges[i], risers[(i + 1) % 4], top_edges[i], risers[i]])])
        for i in range(4)
    ]
    dip = occ.addPoint(length / 2, width / 2, -3)
    top = occ.addSurfaceFilling(occ.addCurveLoop(top_edges), pointTags=[dip])
    occ.addVolume([occ.addSurfaceLoop([bottom, top, *sides])])


def sliver_corner() -> None:
    """A 40 x 30 x 10 block with one corner cut 2 um across: a sliver face, and two tiny edges,
    that OpenCASCADE's defeaturing removes."""
    corners = [(0, 0), (40, 0), (40, 30), (0.002, 30), (0, 29.998)]
    points = [occ.addPoint(x, y, 0) for x, y in corners]
    edges = [occ.addLine(points[i], points[(i + 1) % len(points)]) for i in range(len(points))]
    occ.extrude([(2, occ.addPlaneSurface([occ.addCurveLoop(edges)]))], 0, 0, 10)


def bspline_hole() -> None:
    """A 40 x 30 x 10 plate with a 10 mm hole whose wall is a B-spline surface (a loft through
    three circles), as much exported CAD writes holes."""
    plate = occ.addBox(0, 0, 0, 40, 30, 10)
    rims = [occ.addCurveLoop([occ.addCircle(20, 15, z, 5)]) for z in (-1, 5, 11)]
    occ.cut([(3, plate)], occ.addThruSections(rims, makeSolid=True, makeRuled=False))


def gentle_arch() -> None:
    """A 40 x 30 x 10 block whose top is a B-spline loft through arcs of a 2 m radius (0.1 mm
    high): it fits a cylinder far larger than the part, so it is not a cylinder face."""
    radius = 2000.0
    rise = radius - math.sqrt(radius**2 - 20.0**2)

    def section(y: float) -> int:
        corners = [occ.addPoint(x, y, z) for x, z in ((0, 0), (40, 0), (40, 10), (0, 10))]
        top = occ.addCircleArc(corners[2], occ.addPoint(20, y, 10 + rise - radius), corners[3])
        sides = [occ.addLine(corners[0], corners[1]), occ.addLine(corners[1], corners[2])]
        return occ.addCurveLoop([*sides, top, occ.addLine(corners[3], corners[0])])

    occ.addThruSections([section(y) for y in (0.0, 15.0, 30.0)], makeSolid=True, makeRuled=False)


PARTS = {
    "cone-tip": cone_tip,
    "mixed-fillets": mixed_fillets,
    "tiny-hole": tiny_hole,
    "thin-plate": thin_plate,
    "cube": cube,
    "crossing": crossing,
    "sliver-corner": sliver_corner,
    "bspline-hole": bspline_hole,
    "gentle-arch": gentle_arch,
}
# Parts written as faces only, with no solid.
SURFACE_PARTS = {"open-shell": open_shell}


def write_part(name: str, build) -> None:
    gmsh.model.add(name)
    build()
    occ.synchronize()
    volumes = gmsh.model.getEntities(3)
    if len(volumes) != (0 if name in SURFACE_PARTS else 1):
        raise RuntimeError(f"{name}: unexpected solids {volumes}")
    path = OUT_DIR / f"{name}.step"
    gmsh.write(str(path))
    text = path.read_text()
    text = re.sub(r"(FILE_NAME\('[^']*',')[^']*(')", rf"\g<1>{FIXED_TIMESTAMP}\g<2>", text, count=1)
    # OpenCASCADE numbers the products it writes in a session; the number is not the part's.
    text = re.sub(r"Open CASCADE STEP translator 8\.0 \d+", "Open CASCADE STEP translator 8.0", text)
    # So are assembly usages: number them within the file.
    usages = iter(range(1, 1_000_000))
    text = re.sub(
        r"NEXT_ASSEMBLY_USAGE_OCCURRENCE\('\d+'", lambda _: f"NEXT_ASSEMBLY_USAGE_OCCURRENCE('{next(usages)}'", text
    )
    path.write_text(text)
    volume = f"volume {occ.getMass(*volumes[0]):.1f} mm^3" if volumes else "no solid"
    print(f"{path.name}: {volume}, {len(gmsh.model.getEntities(2))} faces")
    gmsh.model.remove()


def seamless_bore() -> str:
    """STEP text of a 40 x 30 x 10 plate with a 10 mm bore whose wall is one cylindrical face
    bounded by two whole circles, with no seam edge. NIST CTC-01's bolt bores are written so, and
    Gmsh then calls their surface type "Unknown". OpenCASCADE's writer always adds a seam, so this
    part is written by hand."""
    entities: list[str] = []

    def add(text: str) -> str:
        entities.append(text)
        return f"#{len(entities)}"

    def point(x: float, y: float, z: float) -> str:
        return add(f"CARTESIAN_POINT('',({x:.1f},{y:.1f},{z:.1f}))")

    def direction(x: float, y: float, z: float) -> str:
        return add(f"DIRECTION('',({x:.1f},{y:.1f},{z:.1f}))")

    def placement(origin, axis, ref) -> str:
        return add(f"AXIS2_PLACEMENT_3D('',{point(*origin)},{direction(*axis)},{direction(*ref)})")

    corners = {(i, j, k): (40.0 * i, 30.0 * j, 10.0 * k) for i in (0, 1) for j in (0, 1) for k in (0, 1)}
    vertex = {key: add(f"VERTEX_POINT('',{point(*xyz)})") for key, xyz in corners.items()}

    def line(a, b) -> str:
        pa, pb = corners[a], corners[b]
        d = tuple(q - p for p, q in zip(pa, pb))
        length = max(abs(c) for c in d)
        vector = add(f"VECTOR('',{direction(*(c / length for c in d))},{length:.1f})")
        curve = add(f"LINE('',{point(*pa)},{vector})")
        return add(f"EDGE_CURVE('',{vertex[a]},{vertex[b]},{curve},.T.)")

    def circle(z: float) -> str:
        v = add(f"VERTEX_POINT('',{point(25.0, 15.0, z)})")
        curve = add(f"CIRCLE('',{placement((20.0, 15.0, z), (0, 0, 1), (1, 0, 0))},5.0)")
        return add(f"EDGE_CURVE('',{v},{v},{curve},.T.)")

    def loop(*edges: tuple[str, bool]) -> str:
        oriented = [add(f"ORIENTED_EDGE('',*,*,{e},{'.T.' if forward else '.F.'})") for e, forward in edges]
        return add(f"EDGE_LOOP('',({','.join(oriented)}))")

    def plane_face(origin, normal, ref, outer, *inner) -> str:
        bounds = [add(f"FACE_OUTER_BOUND('',{outer},.T.)")] + [add(f"FACE_BOUND('',{i},.T.)") for i in inner]
        plane = add(f"PLANE('',{placement(origin, normal, ref)})")
        return add(f"ADVANCED_FACE('',({','.join(bounds)}),{plane},.T.)")

    e = {
        "b0": line((0, 0, 0), (1, 0, 0)), "b1": line((1, 0, 0), (1, 1, 0)),
        "b2": line((1, 1, 0), (0, 1, 0)), "b3": line((0, 1, 0), (0, 0, 0)),
        "t0": line((0, 0, 1), (1, 0, 1)), "t1": line((1, 0, 1), (1, 1, 1)),
        "t2": line((1, 1, 1), (0, 1, 1)), "t3": line((0, 1, 1), (0, 0, 1)),
        "v0": line((0, 0, 0), (0, 0, 1)), "v1": line((1, 0, 0), (1, 0, 1)),
        "v2": line((1, 1, 0), (1, 1, 1)), "v3": line((0, 1, 0), (0, 1, 1)),
    }
    low, high = circle(0.0), circle(10.0)
    faces = [
        plane_face((0, 0, 0), (0, 0, -1), (1, 0, 0),
                   loop((e["b3"], False), (e["b2"], False), (e["b1"], False), (e["b0"], False)), loop((low, True))),
        plane_face((0, 0, 10), (0, 0, 1), (1, 0, 0),
                   loop((e["t0"], True), (e["t1"], True), (e["t2"], True), (e["t3"], True)), loop((high, False))),
        plane_face((0, 0, 0), (0, -1, 0), (1, 0, 0), loop((e["b0"], True), (e["v1"], True), (e["t0"], False), (e["v0"], False))),
        plane_face((40, 0, 0), (1, 0, 0), (0, 1, 0), loop((e["b1"], True), (e["v2"], True), (e["t1"], False), (e["v1"], False))),
        plane_face((0, 30, 0), (0, 1, 0), (-1, 0, 0), loop((e["b2"], True), (e["v3"], True), (e["t2"], False), (e["v2"], False))),
        plane_face((0, 0, 0), (-1, 0, 0), (0, -1, 0), loop((e["b3"], True), (e["v0"], True), (e["t3"], False), (e["v3"], False))),
    ]
    wall = add(f"CYLINDRICAL_SURFACE('',{placement((20.0, 15.0, 0.0), (0, 0, 1), (1, 0, 0))},5.0)")
    rims = [add(f"FACE_BOUND('',{loop((low, False))},.T.)"), add(f"FACE_BOUND('',{loop((high, True))},.T.)")]
    faces.append(add(f"ADVANCED_FACE('',({','.join(rims)}),{wall},.F.)"))
    shell = add(f"CLOSED_SHELL('',({','.join(faces)}))")
    solid = add(f"MANIFOLD_SOLID_BREP('',{shell})")

    origin = placement((0, 0, 0), (0, 0, 1), (1, 0, 0))
    length = add("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))")
    angle = add("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))")
    solid_angle = add("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())")
    uncertainty = add(f"UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),{length},'distance_accuracy_value','')")
    context = add(
        "(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT"
        f"(({uncertainty}))GLOBAL_UNIT_ASSIGNED_CONTEXT(({length},{angle},{solid_angle}))"
        "REPRESENTATION_CONTEXT('',''))"
    )
    application = add("APPLICATION_CONTEXT('automotive design')")
    add(f"APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,{application})")
    product_context = add(f"PRODUCT_CONTEXT('',{application},'mechanical')")
    product = add(f"PRODUCT('seamless-bore','seamless-bore','',({product_context}))")
    formation = add(f"PRODUCT_DEFINITION_FORMATION('','',{product})")
    definition_context = add(f"PRODUCT_DEFINITION_CONTEXT('part definition',{application},'design')")
    definition = add(f"PRODUCT_DEFINITION('design','',{formation},{definition_context})")
    shape = add(f"PRODUCT_DEFINITION_SHAPE('','',{definition})")
    representation = add(f"ADVANCED_BREP_SHAPE_REPRESENTATION('',({origin},{solid}),{context})")
    add(f"SHAPE_DEFINITION_REPRESENTATION({shape},{representation})")

    data = "\n".join(f"#{i}={text};" for i, text in enumerate(entities, start=1))
    return (
        "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('seamless bore'),'2;1');\n"
        f"FILE_NAME('seamless-bore.step','{FIXED_TIMESTAMP}',(''),(''),'','','');\n"
        "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n"
        f"{data}\nENDSEC;\nEND-ISO-10303-21;\n"
    )


def main() -> None:
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        for name, build in {**PARTS, **SURFACE_PARTS}.items():
            write_part(name, build)
        (OUT_DIR / "seamless-bore.step").write_text(seamless_bore())
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main()
