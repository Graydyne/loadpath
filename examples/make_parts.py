"""Generate the Loadpath sample parts as deterministic STEP files (units: mm).

Run from the repo root:

    .tools/env/bin/python examples/make_parts.py [part ...]

With part names (e.g. robot-arm-link), only those files are written. Every part is built with the
Gmsh OpenCASCADE kernel. The STEP header timestamp is replaced with a fixed value so that re-running
the script produces byte-identical files.

Parts (coordinates in mm, Z up):

cantilever.step
    Bar 100 x 10 x 10. x in [0, 100], y in [-5, 5], z in [-5, 5]. The root face is x = 0, the tip
    face is x = 100. Used for the Euler-Bernoulli / Timoshenko deflection check.

flexure.step
    Square strip 100 x 2 x 2: x in [0, 100], y in [-1, 1], z in [-1, 1]. Slender (L/h = 50) and
    square, so a tip load bends it as a beam (no plate stiffening across it) far enough to turn
    0.46 rad: the large-deflection cantilever (Bisshopp-Drucker elastica) check.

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

stacked-blocks.step
    Two solids that touch: a block 40 x 20 x 10 (x [0, 40], y [0, 20], z [0, 10]) with a block
    20 x 20 x 10 standing on its top (x [10, 30], y [0, 20], z [10, 20]). The file keeps them as
    two solids; import joins them where they touch.

split-bar.step
    The cantilever bar cut at mid-length into two solids that touch: "Root half" x [0, 50] and
    "Tip half" x [50, 100], y in [-5, 5], z in [-5, 5]. Import bonds them where they touch, so
    the bar in axial tension is still PL/AE.

bimetal-bar.step
    Two strips side by side, each 100 x 10 x 5, touching along their length: "Steel strip"
    x [0, 100], y [0, 10], z [0, 5] and "Aluminium strip" x [0, 100], y [10, 20], z [0, 5]. Pulled
    along X they act as parallel bars: delta = F L / (E1 A1 + E2 A2), sigma_i = E_i delta / L.

overlap-blocks.step
    Two blocks that share volume, as an interference left in CAD: 20 x 20 x 10 at x [0, 20] and
    x [15, 35] (y [0, 20], z [0, 10]), overlapping by 5 x 20 x 10 = 1000 mm^3. Never fused.

gap-plates.step
    Two plates 0.1 mm apart, as a modelling gap: "Lower plate" 100 x 50 x 5 (x [0, 100], y [0, 50],
    z [0, 5]) and "Upper plate" the same at z [5.1, 10.1].

electronics-housing.step
    Open-topped electronics housing, a die-cast box: outside 80 x 60 x 30 (x [-40, 40],
    y [-30, 30], z [0, 30]), walls and floor 3 thick, with a 20 x 20 x 2 pad standing on the inside
    floor at its centre (z [3, 5]) where a power component is bolted. Heat goes in at the pad's top
    face and leaves from the outside walls and bottom.

cover-housing.step
    "Housing" 40 x 40 x 20 (x, y [-20, 20], z [0, 20]) with a 20 mm bore along Z through the origin,
    "Cover" 40 x 40 x 5 on top of it (z [20, 25]) with the same bore, and "Shaft" of diameter 19.94
    (0.03 mm clearance all round) from z -5 to 30 through both.

dowel-press.step
    "Block" 30 x 30 x 20 (x, y [-15, 15], z [0, 20]) with a 10 mm hole along Z through the origin,
    and "Dowel" of diameter 10.024 (0.012 mm larger than its hole) filling it, z [0, 20].

ball-on-plate.step
    "Plate" 40 x 40 x 5 (x, y [-20, 20], z [0, 5]) and "Ball" of radius 10 centred at (0, 0, 15),
    touching the plate at one point.

split-bar-gap.step
    The split bar with its halves 0.1 mm apart: "Root half" x [0, 50] and "Tip half"
    x [50.1, 100.1]. Bonded across the gap, the bar in tension is still PL/AE.

cantilever-split-gap.step
    The cantilever cut at mid-length into halves 0.05 mm apart: "Root half" x [0, 50] and "Tip half"
    x [50.05, 100.05], y and z [-5, 5].

lap-strap.step
    "Base plate" 100 x 50 x 5 (x [0, 100], y [0, 50], z [0, 5]) and "Strap" 40 x 20 x 5 at
    x [30, 70], y [15, 35], z [5.1, 10.1]: a strap bonded across a 0.1 mm gap onto the middle of a
    plate, whose bond ends abruptly along the strap's edges.

tie-offset-plates.step
    "Base plate" 100 x 40 x 5 (x [0, 100], y [0, 40], z [0, 5]) and "Top plate" the same at
    y [8, 48], z [5.1, 10.1]: each overhangs the other by 20 %, so a tie across the gap leaves
    a fifth of either face with nothing opposite.

bolted-tee.step
    Bolted joints (assemblies spec 08); every pair 1 mm apart, so the parts are free and only the
    bolts join them. "Base" 120 x 40 x 10 (x [-60, 60], y [-20, 20], z [0, 10]) and "Tee": a
    flange the same size at z [11, 21] with a web 10 x 40 x 40 on it (x [-5, 5], z [21, 61]). Both
    have two 9 mm holes (M8 medium clearance, ISO 273) at x = -40 and x = 40, y = 0, axis Z.

bolted-lap.step
    "Lower plate" 100 x 40 x 10 (x [0, 100], y [0, 40], z [0, 10]) and "Upper plate" the same at
    x [60, 160], z [11, 21], overlapped over x [60, 100], each with an 11 mm hole (M10 medium
    clearance) at (80, 20), axis Z.

bolted-blocks.step
    "Lower block" 60 x 60 x 20 (x, y [-30, 30], z [0, 20]) and "Upper block" 60 x 60 x 19 at
    z [21, 40], each with a 13 mm hole (M12 fine clearance) on the Z axis: a 40 mm grip.

bolted-square.step
    "Base" 120 x 120 x 10 (x, y [-60, 60], z [0, 10]) and "Cover" the same at z [11, 21], each
    with four 9 mm holes at (+-40, +-40), axis Z: a square bolt pattern 80 mm on a side.

bolted-offset.step
    "Lower plate" 60 x 40 x 10 (x [-30, 30], y [-20, 20], z [0, 10]) with a 9 mm hole on the Z
    axis, and "Upper plate" the same at z [11, 21] with its hole 0.3 mm off, at x = 0.3: holes a
    bolt cannot pass through, which Loadpath refuses in words.

preloaded-joint.step
    A preloaded bolted joint (assemblies spec 09): "Lower plate" and "Upper plate", each
    30 x 30 x 10 (x, y [-15, 15]; z [0, 10] and [10, 20]), touching over their whole faces at
    z = 10, each with an 11 mm hole (M10 medium clearance, ISO 273) on the Z axis: a 20 mm grip.
    The plates are about as wide as the bolt's pressure cone (14.4 mm under the head, 26 mm at
    mid-grip), so a pull on their outer faces reaches the joint as the textbook joint diagram has it.

preloaded-joint-skew.step
    The same joint turned 30 degrees about X and then 20 degrees about Z (about the origin), so
    the bolt's axis lies along no global axis: the cut in its shank must pass shear and rotation
    through equations that mix every direction.

sprung-blocks.step
    "Lower block" 40 x 40 x 10 (x, y [-20, 20], z [0, 10]) and "Upper block" the same at
    z [20, 30]: a spring between the facing faces carries the upper one (assemblies spec 07).

twin-cantilevers.step
    Two 100 x 10 x 10 bars side by side, 10 mm apart: "Front bar" x [0, 100], y [-5, 5],
    z [-5, 5] and "Back bar" at y [15, 25]. A rigid link joins their tips (assemblies spec 07).

robot-arm-link.step
    The app's default sample: a machined aluminium robot arm link, 200 mm between joint centres,
    lying in the XY plane with both joint axes along Z. The root joint (centre at the origin) is a
    boss of diameter 52, 17 deep (z in [-8.5, 8.5]), with a 26 bore for the bearing or output
    shaft and 8 M5 clearance holes (diameter 5.5) on a 39 bolt circle; the tip joint (centre at
    x = 200) is a boss of diameter 40, 17 deep, with a 16 bore and 6 M5 clearance holes on a 28
    bolt circle. Between them a 10 mm thick beam (z in [-5, 5]), 34 deep (y) at the root joint
    tapering to 27 at the tip, run into each boss with R20 blends. The beam is pocketed from the
    top (+Z) between a 5 mm perimeter flange and three 5 mm diagonal ribs, over a 5 mm web at the
    back; pocket corners R4, pocket floors R3.5, boss roots R2, outer edges chamfered 1.2.
    LINK_* below holds every dimension.

rematch/<part>--<edit>.step
    The l-bracket, hook and plate-with-hole edited as a CAD user edits them (a hole moved or
    resized, a fillet added, a wall thickened, a feature removed, the same solid built in another
    order so its faces are numbered differently, or exported again unchanged), and edits that set
    look-alike traps (a hole moved most of the way to its neighbour, one hole replaced by two
    mirror-image holes), for the re-import
    benchmark (benchmarks/src/rematch.ts). REMATCH_EDITS lists them.
"""

from __future__ import annotations

import math
import pathlib
import re
import sys
from dataclasses import dataclass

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


def extruded_profile(profile: list[tuple[float, float]], length: float) -> list[tuple[int, int]]:
    """A prism: the closed (y, z) polygon `profile` in the plane x = 0, extruded along +X."""
    points = [occ.addPoint(0, y, z) for y, z in profile]
    lines = [occ.addLine(a, b) for a, b in zip(points, points[1:] + points[:1])]
    surface = occ.addPlaneSurface([occ.addCurveLoop(lines)])
    return occ.extrude([(2, surface)], length, 0, 0)


def cantilever() -> None:
    occ.addBox(0, -5, -5, 100, 10, 10)


def flexure() -> None:
    occ.addBox(0, -1, -1, 100, 2, 2)


def stacked_blocks() -> None:
    occ.addBox(0, 0, 0, 40, 20, 10)
    occ.addBox(10, 0, 10, 20, 20, 10)


def split_bar() -> None:
    occ.addBox(0, -5, -5, 50, 10, 10)
    occ.addBox(50, -5, -5, 50, 10, 10)


def bimetal_bar() -> None:
    occ.addBox(0, 0, 0, 100, 10, 5)
    occ.addBox(0, 10, 0, 100, 10, 5)


def overlap_blocks() -> None:
    occ.addBox(0, 0, 0, 20, 20, 10)
    occ.addBox(15, 0, 0, 20, 20, 10)


def gap_plates() -> None:
    occ.addBox(0, 0, 0, 100, 50, 5)
    occ.addBox(0, 0, 5.1, 100, 50, 5)


def electronics_housing() -> None:
    box = occ.addBox(-40, -30, 0, 80, 60, 30)
    occ.cut([(3, box)], [(3, occ.addBox(-37, -27, 3, 74, 54, 28))])
    pad = occ.addBox(-10, -10, 3, 20, 20, 2)
    occ.fuse([(3, box)], [(3, pad)])


def cover_housing() -> None:
    housing = occ.addBox(-20, -20, 0, 40, 40, 20)
    occ.cut([(3, housing)], [(3, occ.addCylinder(0, 0, -1, 0, 0, 22, 10))])
    cover = occ.addBox(-20, -20, 20, 40, 40, 5)
    occ.cut([(3, cover)], [(3, occ.addCylinder(0, 0, 19, 0, 0, 7, 10))])
    occ.addCylinder(0, 0, -5, 0, 0, 35, 9.97)


def dowel_press() -> None:
    block = occ.addBox(-15, -15, 0, 30, 30, 20)
    occ.cut([(3, block)], [(3, occ.addCylinder(0, 0, -1, 0, 0, 22, 5))])
    occ.addCylinder(0, 0, 0, 0, 0, 20, 5.012)


def ball_on_plate() -> None:
    occ.addBox(-20, -20, 0, 40, 40, 5)
    occ.addSphere(0, 0, 15, 10)


def hertz_sphere() -> None:
    occ.addBox(0, 0, -20, 20, 20, 20)
    sphere = occ.addSphere(0, 0, 20, 20)
    occ.intersect([(3, sphere)], [(3, occ.addBox(0, 0, 0, 20, 20, 20))])


def hertz_cylinder() -> None:
    occ.addBox(0, 0, -20, 20, 2, 20)
    roller = occ.addCylinder(0, 0, 20, 0, 2, 0, 20)
    occ.intersect([(3, roller)], [(3, occ.addBox(0, 0, 0, 20, 2, 20))])


def patch_blocks() -> None:
    occ.addBox(0, 0, 0, 20, 20, 10)
    occ.addBox(0, 0, 10.002, 20, 20, 10)


def split_bar_gap() -> None:
    occ.addBox(0, -5, -5, 50, 10, 10)
    occ.addBox(50.1, -5, -5, 50, 10, 10)


def cantilever_split_gap() -> None:
    occ.addBox(0, -5, -5, 50, 10, 10)
    occ.addBox(50.05, -5, -5, 50, 10, 10)


def lap_strap() -> None:
    occ.addBox(0, 0, 0, 100, 50, 5)
    occ.addBox(30, 15, 5.1, 40, 20, 5)


def tie_offset_plates() -> None:
    occ.addBox(0, 0, 0, 100, 40, 5)
    occ.addBox(0, 8, 5.1, 100, 40, 5)


def drilled_box(x0: float, y0: float, z0: float, dx: float, dy: float, dz: float, holes, d: float) -> int:
    """A box with through holes of diameter `d` along Z at the (x, y) points `holes`."""
    box = occ.addBox(x0, y0, z0, dx, dy, dz)
    cut = [(3, occ.addCylinder(x, y, z0 - 1, 0, 0, dz + 2, d / 2)) for x, y in holes]
    out, _ = occ.cut([(3, box)], cut)
    return out[0][1]


def bolted_tee() -> None:
    holes = [(-40, 0), (40, 0)]
    drilled_box(-60, -20, 0, 120, 40, 10, holes, 9)
    flange = drilled_box(-60, -20, 11, 120, 40, 10, holes, 9)
    occ.fuse([(3, flange)], [(3, occ.addBox(-5, -20, 21, 10, 40, 40))])


def bolted_lap() -> None:
    drilled_box(0, 0, 0, 100, 40, 10, [(80, 20)], 11)
    drilled_box(60, 0, 11, 100, 40, 10, [(80, 20)], 11)


def bolted_blocks() -> None:
    drilled_box(-30, -30, 0, 60, 60, 20, [(0, 0)], 13)
    drilled_box(-30, -30, 21, 60, 60, 19, [(0, 0)], 13)


def bolted_square() -> None:
    holes = [(-40, -40), (40, -40), (-40, 40), (40, 40)]
    drilled_box(-60, -60, 0, 120, 120, 10, holes, 9)
    drilled_box(-60, -60, 11, 120, 120, 10, holes, 9)


def bolted_offset() -> None:
    drilled_box(-30, -20, 0, 60, 40, 10, [(0, 0)], 9)
    drilled_box(-30, -20, 11, 60, 40, 10, [(0.3, 0)], 9)


def preloaded_joint() -> None:
    drilled_box(-8, -8, 0, 16, 16, 10, [(0, 0)], 11)
    drilled_box(-8, -8, 10, 16, 16, 10, [(0, 0)], 11)


def preloaded_joint_skew() -> None:
    preloaded_joint()
    volumes = gmsh.model.occ.getEntities(3)
    occ.rotate(volumes, 0, 0, 0, 1, 0, 0, math.radians(30))
    occ.rotate(volumes, 0, 0, 0, 0, 0, 1, math.radians(20))


def sprung_blocks() -> None:
    occ.addBox(-20, -20, 0, 40, 40, 10)
    occ.addBox(-20, -20, 20, 40, 40, 10)


def twin_cantilevers() -> None:
    occ.addBox(0, -5, -5, 100, 10, 10)
    occ.addBox(0, 15, -5, 100, 10, 10)


def plate_with_hole(
    hole_x: float | None = 0,
    thickness: float = 5,
    rounded: bool = False,
    twin_holes: bool = False,
) -> None:
    """The plate; the keyword arguments are the edits of the re-import benchmark."""
    plate = occ.addBox(-100, -50, 0, 200, 100, thickness)
    if rounded:
        occ.synchronize()
        corners = [
            tag
            for x in (-100, 100)
            for y in (-50, 50)
            for tag in edges_in_box(x - 0.1, y - 0.1, -0.1, x + 0.1, y + 0.1, thickness + 0.1)
        ]
        if len(corners) != 4:
            raise RuntimeError(f"plate corner edges not found: {corners}")
        plate = single_volume(occ.fillet([plate], corners, [10.0]))
    if twin_holes:
        holes = [occ.addCylinder(x, 0, -1, 0, 0, thickness + 2, 10) for x in (-20, 20)]
        occ.cut([(3, plate)], [(3, h) for h in holes])
    elif hole_x is not None:
        hole = occ.addCylinder(hole_x, 0, -1, 0, 0, thickness + 2, 10)
        occ.cut([(3, plate)], [(3, hole)])


def l_bracket_volume(
    mounts: tuple[tuple[float, float], ...] = ((15, 25), (45, 25)),
    mount_diameter: float = 6.5,
    load_hole: bool = True,
    load_hole_x: float = 30,
    wall: float = 5,
    reorder: bool = False,
) -> int:
    """The L bracket; the keyword arguments are the edits of the re-import benchmark."""
    if reorder:
        # The same solid extruded from its profile, so the exported faces are numbered differently.
        fused = extruded_profile([(0, 0), (40, 0), (40, 5), (wall, 5), (wall, 30), (0, 30)], 60)
    else:
        base = occ.addBox(0, 0, 0, 60, 40, 5)
        upright = occ.addBox(0, 0, 0, 60, wall, 30)
        fused, _ = occ.fuse([(3, base)], [(3, upright)])
    body = single_volume(fused)
    holes = [occ.addCylinder(x, y, -1, 0, 0, 7, mount_diameter / 2) for x, y in mounts]
    if load_hole:
        holes.append(occ.addCylinder(load_hole_x, -1, 20, 0, wall + 2, 0, 8 / 2))
    if reorder:
        holes.reverse()
    cut, _ = occ.cut([(3, body)], [(3, h) for h in holes])
    return single_volume(cut)


def l_bracket() -> None:
    l_bracket_volume()


def fillet_inside_corner(body: int, wall: float = 5) -> None:
    occ.synchronize()
    corner = edges_in_box(-1, wall - 0.1, 4.9, 61, wall + 0.1, 5.1)
    if len(corner) != 1:
        raise RuntimeError(f"inside corner edge not found uniquely: {corner}")
    occ.fillet([body], corner, [5.0])


def l_bracket_fillet() -> None:
    fillet_inside_corner(l_bracket_volume())


def thick_cylinder() -> None:
    outer = occ.addCylinder(0, 0, 0, 0, 0, 20, 100, angle=3.141592653589793 / 2)
    inner = occ.addCylinder(0, 0, -1, 0, 0, 22, 50, angle=3.141592653589793 / 2)
    occ.cut([(3, outer)], [(3, inner)])


def hook(
    screws: tuple[float, ...] = (15, 45),
    arm: float = 6,
    lip_round: bool = False,
    reorder: bool = False,
) -> None:
    """The wall hook; the keyword arguments are the edits of the re-import benchmark."""
    back = occ.addBox(0, 0, 0, 30, 5, 60)
    arm_box = occ.addBox(0, 0, 0, 30, 40, arm)
    lip = occ.addBox(0, 35, 0, 30, 5, 20)
    if reorder:
        occ.remove([(3, back), (3, arm_box), (3, lip)], recursive=True)
        profile = [(0, 0), (40, 0), (40, 20), (35, 20), (35, arm), (5, arm), (5, 60), (0, 60)]
        fused = extruded_profile(profile, 30)
    else:
        fused, _ = occ.fuse([(3, back)], [(3, arm_box), (3, lip)])
    body = single_volume(fused)
    occ.synchronize()
    inside_corners = edges_in_box(-1, 4.9, arm - 0.1, 31, 5.1, arm + 0.1) + edges_in_box(
        -1, 34.9, arm - 0.1, 31, 35.1, arm + 0.1
    )
    if len(inside_corners) != 2:
        raise RuntimeError(f"hook inside corners not found: {inside_corners}")
    filleted = occ.fillet([body], inside_corners, [3.0])
    body = single_volume(filleted)
    if lip_round:
        occ.synchronize()
        tip = edges_in_box(-1, 39.9, 19.9, 31, 40.1, 20.1)
        if len(tip) != 1:
            raise RuntimeError(f"hook lip tip edge not found: {tip}")
        body = single_volume(occ.fillet([body], tip, [2.0]))
    holes = [occ.addCylinder(15, -1, z, 0, 7, 0, 4.5 / 2) for z in screws]
    if reorder:
        holes.reverse()
    occ.cut([(3, body)], [(3, h) for h in holes])


@dataclass(frozen=True)
class Joint:
    """One end of the arm link: a boss on the joint axis (parallel to Z) through (x, 0)."""

    x: float
    radius: float
    depth: float  # along the joint axis
    bore: float  # diameter, for the bearing or output shaft
    holes: int  # on the bolt circle, where the motor or harmonic drive mounts
    hole: float  # clearance diameter
    pcd: float  # bolt circle diameter


LINK_ROOT = Joint(x=0.0, radius=26.0, depth=17.0, bore=26.0, holes=8, hole=5.5, pcd=39.0)
LINK_TIP = Joint(x=200.0, radius=20.0, depth=17.0, bore=16.0, holes=6, hole=5.5, pcd=28.0)
LINK_JOINTS = (LINK_ROOT, LINK_TIP)
LINK_BEAM_HALF = (17.0, 13.5)  # half the beam's depth (y), on the line through each joint centre
LINK_THICK = 10.0  # the beam, along the joint axes
LINK_BLEND = 20.0  # outline radius where the beam runs into each boss
LINK_RIM = 4.0  # beam left round each boss, so its root fillet is a full circle
LINK_WALL = 5.0  # the perimeter flange, the ribs and the web
LINK_BOSS_WALL = 4.0  # between a boss's root fillet and the pockets
LINK_RIB_NODES = (46.0, 82.0, 118.0, 154.0)  # x where the ribs meet the flange, top (+y) first
LINK_POCKET_CORNER = 4.0
LINK_POCKET_FLOOR = 3.5
LINK_BOSS_ROOT = 2.0
LINK_EDGE_BREAK = 1.2


def curves_of(volume: int) -> list[int]:
    surfaces = gmsh.model.getBoundary([(3, volume)], combined=False, oriented=False)
    return sorted({t for _, t in gmsh.model.getBoundary(surfaces, combined=False, oriented=False)})


def curve_points(curve: int, n: int = 9) -> list[tuple[float, float, float]]:
    """Points along a curve (OCC bounding boxes are padded, so tests use these instead)."""
    lo, hi = gmsh.model.getParametrizationBounds(1, curve)
    xyz = gmsh.model.getValue(1, curve, [lo[0] + (hi[0] - lo[0]) * k / (n - 1) for k in range(n)])
    return [(xyz[i], xyz[i + 1], xyz[i + 2]) for i in range(0, len(xyz), 3)]


def flat_at(curve: int, z: float) -> bool:
    return all(abs(p[2] - z) < 1e-6 for p in curve_points(curve))


def along_z(curve: int) -> bool:
    points = curve_points(curve, 2)
    return abs(points[0][0] - points[1][0]) < 1e-6 and abs(points[0][1] - points[1][1]) < 1e-6


def link_edge_y(x: float, side: float, inset: float = 0.0) -> float:
    """The beam's edge on `side` (+1 upper, -1 lower), moved `inset` into the beam."""
    h0, h1 = LINK_BEAM_HALF
    return side * (h0 + (h1 - h0) * x / LINK_TIP.x - inset)


def link_outline() -> int:
    """The link seen along the joint axes: two end circles joined by the tapered beam, blended."""
    h0, h1 = LINK_BEAM_HALF
    pt = lambda p: occ.addPoint(p[0], p[1], 0)  # noqa: E731
    sides = {}
    for side in (1.0, -1.0):
        m = side * (h1 - h0) / LINK_TIP.x
        lift = side * LINK_BLEND * math.sqrt(1 + m * m)
        corners = []
        for joint, toward in ((LINK_ROOT, 1.0), (LINK_TIP, -1.0)):
            # The blend centre is LINK_BLEND off the beam edge and LINK_BLEND off the end circle.
            r, a = joint.radius + LINK_RIM, side * h0 + lift
            reach = r + LINK_BLEND
            qa, qb, qc = 1 + m * m, 2 * (a * m - joint.x), joint.x**2 + a * a - reach**2
            x = (-qb + toward * math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa)
            centre = (x, a + m * x)
            on_end = (joint.x + (x - joint.x) * r / reach, centre[1] * r / reach)
            beam_x = x + side * m * LINK_BLEND / math.sqrt(1 + m * m)  # the foot of the centre
            on_beam = (beam_x, link_edge_y(beam_x, side))
            corners.append((on_end, centre, on_beam))
        sides[side] = corners
    root_c, tip_c = pt((LINK_ROOT.x, 0)), pt((LINK_TIP.x, 0))
    root_back = pt((LINK_ROOT.x - LINK_ROOT.radius - LINK_RIM, 0))
    tip_back = pt((LINK_TIP.x + LINK_TIP.radius + LINK_RIM, 0))
    (r_end, r_c, r_beam), (t_end, t_c, t_beam) = sides[1.0]
    p = [pt(r_end), pt(r_beam), pt(t_beam), pt(t_end)]
    upper = [
        occ.addCircleArc(root_back, root_c, p[0]),
        occ.addCircleArc(p[0], pt(r_c), p[1]),
        occ.addLine(p[1], p[2]),
        occ.addCircleArc(p[2], pt(t_c), p[3]),
        occ.addCircleArc(p[3], tip_c, tip_back),
    ]
    (r_end, r_c, r_beam), (t_end, t_c, t_beam) = sides[-1.0]
    q = [pt(r_end), pt(r_beam), pt(t_beam), pt(t_end)]
    lower = [
        occ.addCircleArc(tip_back, tip_c, q[3]),
        occ.addCircleArc(q[3], pt(t_c), q[2]),
        occ.addLine(q[2], q[1]),
        occ.addCircleArc(q[1], pt(r_c), q[0]),
        occ.addCircleArc(q[0], root_c, root_back),
    ]
    return occ.addPlaneSurface([occ.addCurveLoop(upper + lower)])


Polygon = list[tuple[float, float]]


def clip(poly: Polygon, a: float, b: float, c: float) -> Polygon:
    """The part of a convex polygon where a x + b y <= c."""
    out = []
    for p, q in zip(poly, poly[1:] + poly[:1]):
        fp, fq = a * p[0] + b * p[1] - c, a * q[0] + b * q[1] - c
        if fp <= 0:
            out.append(p)
        if fp * fq < 0:
            t = fp / (fp - fq)
            out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def link_pocket_outlines() -> list[Polygon]:
    """Each pocket seen along the joint axes, root to tip, before the boss clearance is cut."""
    h0, h1 = LINK_BEAM_HALF
    m = (h1 - h0) / LINK_TIP.x
    sides = (1.0, -1.0) * len(LINK_RIB_NODES)
    nodes = [(x, link_edge_y(x, side, LINK_WALL)) for x, side in zip(LINK_RIB_NODES, sides)]
    ribs = []  # each rib's centre line: unit normal pointing to +x, and offset
    for (xa, ya), (xb, yb) in zip(nodes, nodes[1:]):
        length = math.hypot(xb - xa, yb - ya)
        nx, ny = (yb - ya) / length, -(xb - xa) / length
        if nx < 0:
            nx, ny = -nx, -ny
        ribs.append((nx, ny, nx * xa + ny * ya))
    outlines = []
    for k in range(len(ribs) + 1):
        poly = [(LINK_ROOT.x, -h0), (LINK_TIP.x, -h0), (LINK_TIP.x, h0), (LINK_ROOT.x, h0)]
        poly = clip(poly, -m, 1.0, h0 - LINK_WALL)  # under the upper flange
        poly = clip(poly, -m, -1.0, h0 - LINK_WALL)  # over the lower flange
        if k > 0:
            nx, ny, d = ribs[k - 1]
            poly = clip(poly, -nx, -ny, -(d + LINK_WALL / 2))  # past the rib before
        if k < len(ribs):
            nx, ny, d = ribs[k]
            poly = clip(poly, nx, ny, d - LINK_WALL / 2)  # short of the rib after
        outlines.append(poly)
    return outlines


def link_pockets(z_floor: float, z_open: float) -> list[int]:
    """The pockets as cutting tools from `z_floor` up past the top, corners and floor rounded."""
    height = z_open - z_floor
    tools = []
    for poly in link_pocket_outlines():
        ids = [occ.addPoint(x, y, z_floor) for x, y in poly]
        loop = occ.addCurveLoop([occ.addLine(a, b) for a, b in zip(ids, ids[1:] + ids[:1])])
        tool = single_volume(occ.extrude([(2, occ.addPlaneSurface([loop]))], 0, 0, height))
        xs = [x for x, _ in poly]
        for joint in LINK_JOINTS:
            clearance = joint.radius + LINK_BOSS_ROOT + LINK_BOSS_WALL
            if min(xs) < joint.x + clearance and max(xs) > joint.x - clearance:
                cylinder = occ.addCylinder(joint.x, 0, z_floor - 1, 0, 0, height + 2, clearance)
                tool = single_volume(occ.cut([(3, tool)], [(3, cylinder)])[0])
        occ.synchronize()
        corners = [c for c in curves_of(tool) if along_z(c)]
        tool = single_volume(occ.fillet([tool], corners, [LINK_POCKET_CORNER]))
        occ.synchronize()
        floor = [c for c in curves_of(tool) if flat_at(c, z_floor)]
        tools.append(single_volume(occ.fillet([tool], floor, [LINK_POCKET_FLOOR])))
    return tools


def link_joint_of(x: float) -> Joint:
    return LINK_ROOT if x < (LINK_ROOT.x + LINK_TIP.x) / 2 else LINK_TIP


def robot_arm_link() -> None:
    beam = single_volume(occ.extrude([(2, link_outline())], 0, 0, LINK_THICK))
    occ.translate([(3, beam)], 0, 0, -LINK_THICK / 2)
    bosses = [occ.addCylinder(j.x, 0, -j.depth / 2, 0, 0, j.depth, j.radius) for j in LINK_JOINTS]
    body = single_volume(occ.fuse([(3, beam)], [(3, b) for b in bosses])[0])
    occ.synchronize()

    def on_boss_circle(c: int) -> bool:
        x, y, _ = curve_points(c, 3)[1]
        joint = link_joint_of(x)
        return abs(math.hypot(x - joint.x, y) - joint.radius) < 1e-6

    # Where each boss rises from the beam's two faces: a full circle each.
    on_beam_face = lambda c: any(flat_at(c, s * LINK_THICK / 2) for s in (1, -1))  # noqa: E731
    roots = [c for c in curves_of(body) if on_boss_circle(c) and on_beam_face(c)]
    if len(roots) != 4:
        raise RuntimeError(f"boss root edges not found: {roots}")
    body = single_volume(occ.fillet([body], roots, [LINK_BOSS_ROOT]))
    occ.synchronize()

    def outer(c: int) -> bool:
        """The boss end circles, and the outline's edges on the beam's faces."""
        x, y, z = curve_points(c, 3)[1]
        joint = link_joint_of(x)
        if any(flat_at(c, s * joint.depth / 2) for s in (1, -1)):
            return on_boss_circle(c)
        beside_boss = math.hypot(x - joint.x, y) < joint.radius + LINK_BOSS_ROOT + 1e-6
        return not beside_boss and on_beam_face(c)

    edges = [c for c in curves_of(body) if outer(c)]
    faces = [gmsh.model.getAdjacencies(1, c)[0][0] for c in edges]
    body = single_volume(occ.chamfer([body], edges, faces, [LINK_EDGE_BREAK]))
    # Pockets open to the top (+Z), over a web at the back.
    pockets = link_pockets(LINK_WALL - LINK_THICK / 2, max(j.depth for j in LINK_JOINTS))
    body = single_volume(occ.cut([(3, body)], [(3, t) for t in pockets])[0])
    holes = []
    for j in LINK_JOINTS:
        length = j.depth + 2
        holes.append(occ.addCylinder(j.x, 0, -length / 2, 0, 0, length, j.bore / 2))
        for k in range(j.holes):
            a = 2 * math.pi * (k + 0.5) / j.holes
            at = (j.x + j.pcd / 2 * math.cos(a), j.pcd / 2 * math.sin(a))
            holes.append(occ.addCylinder(at[0], at[1], -length / 2, 0, 0, length, j.hole / 2))
    occ.cut([(3, body)], [(3, h) for h in holes])


PARTS = {
    "cantilever": cantilever,
    "flexure": flexure,
    "plate-with-hole": plate_with_hole,
    "l-bracket": l_bracket,
    "l-bracket-fillet": l_bracket_fillet,
    "thick-cylinder": thick_cylinder,
    "hook": hook,
    "stacked-blocks": stacked_blocks,
    "robot-arm-link": robot_arm_link,
    "split-bar": split_bar,
    "bimetal-bar": bimetal_bar,
    "overlap-blocks": overlap_blocks,
    "gap-plates": gap_plates,
    "cover-housing": cover_housing,
    "electronics-housing": electronics_housing,
    "dowel-press": dowel_press,
    "ball-on-plate": ball_on_plate,
    "split-bar-gap": split_bar_gap,
    "cantilever-split-gap": cantilever_split_gap,
    "tie-offset-plates": tie_offset_plates,
    "lap-strap": lap_strap,
    "hertz-sphere": hertz_sphere,
    "hertz-cylinder": hertz_cylinder,
    "patch-blocks": patch_blocks,
    "bolted-tee": bolted_tee,
    "bolted-lap": bolted_lap,
    "bolted-blocks": bolted_blocks,
    "bolted-square": bolted_square,
    "bolted-offset": bolted_offset,
    "preloaded-joint": preloaded_joint,
    "preloaded-joint-skew": preloaded_joint_skew,
    "sprung-blocks": sprung_blocks,
    "twin-cantilevers": twin_cantilevers,
}
# Parts that are more than one solid, with how many; every other part is one.
SOLIDS = {
    "stacked-blocks": 2,
    "split-bar": 2,
    "bimetal-bar": 2,
    "overlap-blocks": 2,
    "gap-plates": 2,
    "cover-housing": 3,
    "dowel-press": 2,
    "ball-on-plate": 2,
    "split-bar-gap": 2,
    "cantilever-split-gap": 2,
    "tie-offset-plates": 2,
    "lap-strap": 2,
    "hertz-sphere": 2,
    "hertz-cylinder": 2,
    "patch-blocks": 2,
    "bolted-tee": 2,
    "bolted-lap": 2,
    "bolted-blocks": 2,
    "bolted-square": 2,
    "bolted-offset": 2,
    "preloaded-joint": 2,
    "preloaded-joint-skew": 2,
    "sprung-blocks": 2,
    "twin-cantilevers": 2,
}
# The product name each solid of a part carries in its STEP file, in the order it was built. Gmsh
# writes OpenCASCADE's own label ("Open CASCADE STEP translator 8.0 1.2"), which is replaced.
NAMES = {
    "split-bar": ("Root half", "Tip half"),
    "bimetal-bar": ("Steel strip", "Aluminium strip"),
    "gap-plates": ("Lower plate", "Upper plate"),
    "cover-housing": ("Housing", "Cover", "Shaft"),
    "dowel-press": ("Block", "Dowel"),
    "ball-on-plate": ("Plate", "Ball"),
    "split-bar-gap": ("Root half", "Tip half"),
    "cantilever-split-gap": ("Root half", "Tip half"),
    "tie-offset-plates": ("Base plate", "Top plate"),
    "lap-strap": ("Base plate", "Strap"),
    "hertz-sphere": ("Block", "Sphere"),
    "hertz-cylinder": ("Block", "Roller"),
    "patch-blocks": ("Base", "Block"),
    "bolted-tee": ("Base", "Tee"),
    "bolted-lap": ("Lower plate", "Upper plate"),
    "bolted-blocks": ("Lower block", "Upper block"),
    "bolted-square": ("Base", "Cover"),
    "bolted-offset": ("Lower plate", "Upper plate"),
    "preloaded-joint": ("Lower plate", "Upper plate"),
    "preloaded-joint-skew": ("Lower plate", "Upper plate"),
    "sprung-blocks": ("Lower block", "Upper block"),
    "twin-cantilevers": ("Front bar", "Back bar"),
}


# The re-import benchmark (benchmarks/src/rematch.ts): each sample part edited the way a CAD user
# edits it, written to examples/rematch/<part>--<edit>.step. "same" is the part exported again.
REMATCH_EDITS = {
    "l-bracket--same": l_bracket,
    "l-bracket--hole-moved": lambda: l_bracket_volume(mounts=((15, 25), (40, 25))),
    "l-bracket--hole-moved-far": lambda: l_bracket_volume(mounts=((15, 25), (30, 25))),
    "l-bracket--hole-bigger": lambda: l_bracket_volume(mount_diameter=8.5),
    "l-bracket--load-hole-moved": lambda: l_bracket_volume(load_hole_x=45),
    "l-bracket--fillet-added": l_bracket_fillet,
    "l-bracket--wall-thicker": lambda: l_bracket_volume(wall=7),
    "l-bracket--hole-removed": lambda: l_bracket_volume(load_hole=False),
    "l-bracket--mount-removed": lambda: l_bracket_volume(mounts=((45, 25),)),
    "l-bracket--reordered": lambda: l_bracket_volume(reorder=True),
    "hook--same": hook,
    "hook--hole-moved": lambda: hook(screws=(15, 40)),
    "hook--hole-moved-far": lambda: hook(screws=(15, 30)),
    "hook--fillet-added": lambda: hook(lip_round=True),
    "hook--arm-thicker": lambda: hook(arm=8),
    "hook--hole-removed": lambda: hook(screws=(45,)),
    "hook--reordered": lambda: hook(reorder=True),
    "plate-with-hole--same": plate_with_hole,
    "plate-with-hole--hole-moved": lambda: plate_with_hole(hole_x=15),
    "plate-with-hole--fillet-added": lambda: plate_with_hole(rounded=True),
    "plate-with-hole--thicker": lambda: plate_with_hole(thickness=6),
    "plate-with-hole--hole-removed": lambda: plate_with_hole(hole_x=None),
    "plate-with-hole--twin-holes": lambda: plate_with_hole(twin_holes=True),
}


def write_part(name: str, build, out_dir: pathlib.Path = OUT_DIR) -> None:
    gmsh.model.add(name)
    build()
    occ.synchronize()
    volumes = gmsh.model.getEntities(3)
    if len(volumes) != SOLIDS.get(name, 1):
        raise RuntimeError(f"{name}: expected {SOLIDS.get(name, 1)} solids, got {volumes}")
    out_dir.mkdir(exist_ok=True)
    path = out_dir / f"{name}.step"
    gmsh.write(str(path))
    text = path.read_text()
    text = re.sub(r"(FILE_NAME\('[^']*',')[^']*(')", rf"\g<1>{FIXED_TIMESTAMP}\g<2>", text, count=1)
    for i, label in enumerate(NAMES.get(name, ()), start=1):
        text = re.sub(rf"'Open CASCADE STEP translator [0-9.]+ [0-9]+\.{i}'", f"'{label}'", text)
    path.write_text(text)
    volume = sum(occ.getMass(*v) for v in volumes)
    print(f"{path.name}: volume {volume:.1f} mm^3, {len(gmsh.model.getEntities(2))} faces")
    gmsh.model.remove()


def main(names: list[str]) -> None:
    """Write every part, or only the ones named (e.g. "robot-arm-link")."""
    unknown = [n for n in names if n not in PARTS and n not in REMATCH_EDITS]
    if unknown:
        raise SystemExit(f"unknown parts {unknown}; the parts are {[*PARTS, *REMATCH_EDITS]}")
    wanted = lambda name: not names or name in names  # noqa: E731
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        for name, build in PARTS.items():
            if wanted(name):
                write_part(name, build)
        for name, build in REMATCH_EDITS.items():
            if wanted(name):
                write_part(name, build, OUT_DIR / "rematch")
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1:])
