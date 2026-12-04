"""Mesh a STEP file with second-order tetrahedra (CalculiX C3D10) and report quality.

Request: {"stepPath": str, "workDir": str, "globalSize": float,
          "refinements": [{"faces": ["f3", ...], "size": float}]}
Response: header JSON; bulk arrays are written to <workDir>/mesh.bin (byte offsets in "layout").

Conventions of the output (all indices are 0-based):
- elements: 10 node indices per tetrahedron in CalculiX C3D10 order
  (corners 1-4, then midside nodes of edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4), positive volume.
- faceElementFaces: (element, local face) pairs, local face 1..4 in CalculiX order
  F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1 (each ordered so its normal points into the element).
- surfaceTriangles: 6 node indices per boundary triangle (corners a b c, midsides ab bc ca),
  counter-clockwise seen from outside.
"""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass
from typing import Any, Iterable

import gmsh
import numpy as np

from common import HelperError, face_id, load_step, log, parse_tag, require, serve
from ball_field import ball_field

TET10 = 11
TRI6 = 9

# Gmsh orders the last two midside nodes of a 10-node tet as edges (3-4, 2-4) (1-based);
# CalculiX expects (2-4, 3-4).
GMSH_TO_CCX = np.array([0, 1, 2, 3, 4, 5, 6, 7, 9, 8])
# Swapping corners 2 and 3 (to fix a negative volume) permutes the CalculiX node list like this.
CCX_MIRROR = np.array([0, 2, 1, 3, 6, 5, 4, 7, 9, 8])
# CalculiX tet faces as (corner, corner, corner, midside, midside, midside), 0-based node slots.
CCX_FACES = np.array(
    [
        [0, 1, 2, 4, 5, 6],  # F1: 1-2-3
        [0, 3, 1, 7, 8, 4],  # F2: 1-4-2
        [1, 3, 2, 8, 9, 5],  # F3: 2-4-3
        [2, 3, 0, 9, 7, 6],  # F4: 3-4-1
    ]
)
# Gmsh's 10-node tet: the corners (0-based) each midside node (slots 4..9) sits between.
GMSH_MIDSIDE_CORNERS = np.array([[0, 1], [1, 2], [2, 0], [0, 3], [2, 3], [1, 3]])
STRAIGHTEN_PASSES = 10
WORST_COUNT = 20
ELEMENTS_PER_CIRCLE = 12
POOR_SICN = 0.2
# Curved elements below this quality are straightened (Gmsh's own optimizer threshold, HighOrderThresholdMin).
CURVED_SICN_MIN = 0.1


# Curvature sizing asks for at least ELEMENTS_PER_CIRCLE elements round every curve, which real CAD
# breaks in two ways. A face that closes to a point (a cone tip, a B-spline corner blend) asks for
# sizes that shrink to zero there, and Gmsh never finishes. And a part covered in sub-millimetre
# fillets asks for a million elements at a "3 mm" mesh. So curvature sizing stops at a floor, a
# fraction of the size asked for at each point: the smallest fraction in this ladder whose surface
# mesh is at most SURFACE_BUDGET times the surface mesh without curvature sizing. Features smaller
# than about 2 * fraction * size then get fewer elements round them; a refinement restores them.
# Every benchmark and example asks for at least 0.1 of the size and stays within 3x, so the first
# rung leaves them as they were.
FLOOR_FRACTIONS = (0.1, 0.15, 0.2, 0.25, 0.35, 0.5)
SURFACE_BUDGET = 4.0
# When Gmsh's 2D mesher fails on a surface (a periodic face whose curvature sizing asks too much,
# overlapping facets), that surface alone is meshed again and every other surface keeps its mesh.
# Remedies in order, as (algorithm, curvature floor on that surface and its boundary curves): first
# hold curvature sizing further off it (SimJEB bracket 0's periodic f252 meshes at a floor of 0.25,
# not 0.1), then try Delaunay and MeshAdapt. Re-meshing the whole part for each try cost bracket 0
# about 320 s, and each failed try on f252 alone takes minutes inside Gmsh's periodic mesher, so
# the remedy most likely to work comes first.
FRONTAL_DELAUNAY, DELAUNAY, MESH_ADAPT = 6, 5, 1
ALGORITHM_NAMES = {FRONTAL_DELAUNAY: "Frontal-Delaunay", DELAUNAY: "Delaunay", MESH_ADAPT: "MeshAdapt"}
SURFACE_REMEDIES = (
    (FRONTAL_DELAUNAY, 0.25),
    (FRONTAL_DELAUNAY, 0.5),
    (FRONTAL_DELAUNAY, 1.0),
    (DELAUNAY, 1.0),
    (MESH_ADAPT, 1.0),
)
FAILED_SURFACE = re.compile(r"surface (\d+)")


@dataclass(frozen=True)
class SizedBox:
    """A box (mm) inside which a refinement asks for `size`, transition zone included."""

    lo: tuple[float, float, float]
    hi: tuple[float, float, float]
    size: float


class SizeFloor:
    """Gmsh size callback: Gmsh's size at a point, but at least `fraction` of the size asked there.

    A surface that needed a higher floor to mesh (see `SurfaceMesher.rescue`) keeps it in
    `surfaces`, and its boundary curves in `curves`.
    """

    def __init__(self, global_size: float, boxes: list[SizedBox]) -> None:
        self.global_size = global_size
        self.boxes = [(*b.lo, *b.hi, b.size) for b in boxes]
        self.fraction = FLOOR_FRACTIONS[0]
        self.surfaces: dict[int, float] = {}
        self.curves: dict[int, float] = {}

    def at(self, dim: int, tag: int) -> float:
        """The floor (a fraction of the requested size) on entity (dim, tag)."""
        own = self.surfaces if dim == 2 else self.curves if dim == 1 else {}
        return max(self.fraction, own.get(tag, 0.0))

    def __call__(self, dim: int, tag: int, x: float, y: float, z: float, lc: float) -> float:
        requested = self.global_size
        for x0, y0, z0, x1, y1, z1, size in self.boxes:
            if size < requested and x0 <= x <= x1 and y0 <= y <= y1 and z0 <= z <= z1:
                requested = size
        return max(lc, self.at(dim, tag) * requested)


@dataclass(frozen=True)
class SurfaceFix:
    """A surface the 2D mesher failed on, and what meshed it."""

    surface: int
    error: str
    algorithm: int
    floor: float

    def describe(self) -> dict[str, Any]:
        return {
            "face": face_id(self.surface),
            "error": self.error,
            "algorithm": ALGORITHM_NAMES[self.algorithm],
            "curvatureFloor": self.floor,
        }


def ramp(size: float, global_size: float) -> float:
    """Distance over which a refinement grows back to the global size: a third of a size per mm."""
    return 3.0 * max(global_size - size, 0.0)


def apply_sizing(global_size: float, refinements: list[dict[str, Any]], surfaces: set[int]) -> SizeFloor:
    gmsh.option.setNumber("Mesh.MeshSizeMax", global_size)
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    thresholds = []
    boxes: list[SizedBox] = []
    for refinement in refinements:
        # Ball-field refinement (W1-tools): sized inside a ball, see ball_field.py.
        if refinement.get("by") == "around":
            thresholds.append(ball_field(refinement, global_size))
            size = float(refinement["size"])
            center = np.asarray(refinement["around"]["center"], dtype=float)
            reach = float(refinement["around"]["radius"]) + ramp(size, global_size)
            boxes.append(SizedBox(tuple(center - reach), tuple(center + reach), size))
            continue
        tags = [parse_tag(f) for f in refinement["faces"]]
        unknown = [face_id(t) for t in tags if t not in surfaces]
        if unknown:
            raise HelperError(
                "UnknownFace",
                f"Refinement names faces that are not in this geometry: {', '.join(unknown)}.",
                "Re-import the geometry and resolve the refinement target again.",
            )
        size = float(refinement["size"])
        distance = gmsh.model.mesh.field.add("Distance")
        gmsh.model.mesh.field.setNumbers(distance, "SurfacesList", tags)
        gmsh.model.mesh.field.setNumber(distance, "Sampling", 40)
        threshold = gmsh.model.mesh.field.add("Threshold")
        gmsh.model.mesh.field.setNumber(threshold, "InField", distance)
        gmsh.model.mesh.field.setNumber(threshold, "SizeMin", size)
        gmsh.model.mesh.field.setNumber(threshold, "SizeMax", global_size)
        gmsh.model.mesh.field.setNumber(threshold, "DistMin", size)
        # Grow by about a third of the local size per unit distance: a smooth transition.
        gmsh.model.mesh.field.setNumber(threshold, "DistMax", size + ramp(size, global_size))
        thresholds.append(threshold)
        corners = np.array([gmsh.model.getBoundingBox(2, t) for t in tags])
        reach = size + ramp(size, global_size)
        lo, hi = corners[:, :3].min(axis=0) - reach, corners[:, 3:].max(axis=0) + reach
        boxes.append(SizedBox(tuple(lo), tuple(hi), size))
    if thresholds:
        background = gmsh.model.mesh.field.add("Min")
        gmsh.model.mesh.field.setNumbers(background, "FieldsList", thresholds)
        gmsh.model.mesh.field.setAsBackgroundMesh(background)
        gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
    floor = SizeFloor(global_size, boxes)
    gmsh.model.mesh.setSizeCallback(floor)
    return floor


def surface_triangles() -> int:
    return sum(len(tags) for tags in gmsh.model.mesh.getElements(2)[1])


def surface_elements(surface: int) -> int:
    return sum(len(tags) for tags in gmsh.model.mesh.getElements(2, surface)[1])


class SurfaceMesher:
    """Gmsh's 2D mesh, re-meshing only the surfaces that fail.

    `fixes` records what meshed each failed surface; the algorithm stays set on the surface and the
    floor in `floor.surfaces`, so later trials and the final mesh mesh it the same way at once.
    """

    def __init__(self, floor: SizeFloor, fail_below: dict[int, float]) -> None:
        """`fail_below` (testing only, the request's `failSurfaces`): surfaces whose 2D mesh is made
        to fail while their floor is below the given fraction, as bracket 0's f252 fails for real."""
        self.floor = floor
        self.fixes: dict[int, SurfaceFix] = {}
        self.fail_below = fail_below

    def generate(self) -> None:
        """Gmsh's 2D mesh of every surface; a surface it names in an error is rescued alone.

        An error stops Gmsh before it meshes the surfaces after the failed one, so those are then
        meshed as they would have been (Mesh.MeshOnlyEmpty), not rescued: only a surface Gmsh
        names failed.
        """
        try:
            self._generate_all()
            return
        except Exception as error:  # noqa: BLE001 - a failed surface is re-meshed below
            message = str(error)
        gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 1)
        try:
            while True:
                failed = self._named(message)
                if not failed or any(s in self.fixes for s in failed):
                    raise RuntimeError(message)
                for surface in failed:
                    self.rescue(surface, message)
                try:
                    self._generate_all()
                    return
                except Exception as error:  # noqa: BLE001 - another surface failed
                    message = str(error)
        finally:
            gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 0)

    def _generate_all(self) -> None:
        gmsh.model.mesh.generate(2)
        self._check_injected(s for _, s in gmsh.model.getEntities(2))

    def _check_injected(self, surfaces: Iterable[int]) -> None:
        for s in surfaces:
            below = self.fail_below.get(s)
            if below is not None and self.floor.at(2, s) < below:
                gmsh.model.mesh.clear([(2, s)])
                raise RuntimeError(f"Impossible to mesh periodic surface {s} (injected for testing)")

    @staticmethod
    def _named(message: str) -> list[int]:
        """The surfaces a Gmsh error names, in order."""
        return list(dict.fromkeys(int(m) for m in FAILED_SURFACE.findall(message)))

    def rescue(self, surface: int, error: str) -> None:
        """Mesh `surface` again with each remedy in turn, and raise if none works.

        A remedy applies to the surface and its boundary curves: on bracket 0, f252 fails inside a
        boundary meshed at the fine floor whatever its own floor is. So the curves are meshed again
        too, and with them the nearby surfaces that share them or their end points; every other
        surface keeps its mesh.
        """
        reason = error.splitlines()[0] if error else "unknown error"
        curves = sorted({abs(c) for _, c in gmsh.model.getBoundary([(2, surface)], combined=False, oriented=False)})
        # Clearing a curve clears its end points, so every curve through those points is cleared
        # with it, and every surface those curves bound.
        points = {abs(p) for c in curves for _, p in gmsh.model.getBoundary([(1, c)], oriented=False)}
        cleared = sorted(set(curves) | {int(c) for p in points for c in gmsh.model.getAdjacencies(0, p)[0]})
        patch = sorted({surface} | {int(s) for c in cleared for s in gmsh.model.getAdjacencies(1, c)[0]})
        current = self.floor.at(2, surface)
        for algorithm, fraction in SURFACE_REMEDIES:
            if fraction < current:
                continue
            gmsh.model.mesh.clear([(2, s) for s in patch])
            gmsh.model.mesh.clear([(1, c) for c in cleared])
            gmsh.model.mesh.setAlgorithm(2, surface, algorithm)
            self.floor.surfaces[surface] = fraction
            self.floor.curves.update({c: fraction for c in curves})
            started = time.monotonic()
            try:
                # Gmsh skips the 1D step once the model has a mesh, so the cleared curves first.
                gmsh.model.mesh.generate(1)
                gmsh.model.mesh.generate(2)
                self._check_injected([surface])
            except Exception as retry:  # noqa: BLE001 - try the next remedy
                # generate(2) also meshes the surfaces the first error left empty; one of those
                # failing is the caller's next surface to rescue, not this remedy failing.
                if surface in self._named(str(retry)) or surface_elements(surface) == 0:
                    log(
                        f"{face_id(surface)}: {ALGORITHM_NAMES[algorithm]} at floor {fraction} failed "
                        f"in {time.monotonic() - started:.1f} s ({retry})"
                    )
                    continue
            if surface_elements(surface) == 0:
                continue
            self.fixes[surface] = SurfaceFix(surface, reason, algorithm, fraction)
            log(
                f"2D mesh of {face_id(surface)} failed ({reason}); re-meshed it and its {len(patch) - 1} "
                f"neighbours alone with {ALGORITHM_NAMES[algorithm]}, curvature floor {fraction}, "
                f"in {time.monotonic() - started:.1f} s"
            )
            return
        raise RuntimeError(f"{face_id(surface)} could not be meshed by any remedy: {reason}")


def choose_floor(surfaces: SurfaceMesher) -> None:
    """Set the floor to the lowest rung whose surface mesh fits the budget, from trial 2D meshes.

    The first rung is tried first (it leaves well-behaved parts exactly as they were), then the
    others by bisection, since the count falls as the floor rises: at most four trials. The trials
    are cleared afterwards: Gmsh meshes a volume differently on top of an existing surface mesh than
    in one go, so the final mesh is made in one go, as it always was.
    """
    floor = surfaces.floor
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0)
    surfaces.generate()
    budget = SURFACE_BUDGET * surface_triangles()
    # At least 12 elements around a full circle, so holes and fillets are resolved at any global size.
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", ELEMENTS_PER_CIRCLE)

    def fits(rung: int) -> bool:
        gmsh.model.mesh.clear()
        floor.fraction = FLOOR_FRACTIONS[rung]
        try:
            surfaces.generate()
        except Exception as error:  # noqa: BLE001 - a higher floor is the remedy
            log(f"2D mesh failed with the floor at {floor.fraction} ({error})")
            return False
        triangles = surface_triangles()
        log(f"floor at {floor.fraction} of the size: {triangles} surface triangles (budget {budget:.0f})")
        return triangles <= budget

    low, high = 0, len(FLOOR_FRACTIONS) - 1  # the answer is in [low, high]; high is the fallback
    if not fits(0):
        low = 1
        while low < high:
            middle = (low + high) // 2
            if fits(middle):
                high = middle
            else:
                low = middle + 1
    floor.fraction = FLOOR_FRACTIONS[low]
    gmsh.model.mesh.clear()


def generate(surfaces: SurfaceMesher) -> None:
    # One thread for the linear mesh, which is then the same for the same input (the singularity
    # check, a re-solve with local refinement, relies on it). Delaunay, not HXT: HXT is about 2x faster
    # overall but leaves elements 10-15% larger than the refinement field asks for, so "halving"
    # the mesh at a hot spot no longer halves it and singular corners look converged.
    gmsh.option.setNumber("General.NumThreads", 1)
    gmsh.option.setNumber("Mesh.Algorithm", FRONTAL_DELAUNAY)
    gmsh.option.setNumber("Mesh.Algorithm3D", 1)
    gmsh.option.setNumber("Mesh.Optimize", 1)
    gmsh.option.setNumber("Mesh.OptimizeNetgen", 1)
    gmsh.option.setNumber("Mesh.ElementOrder", 1)
    gmsh.option.setNumber("Mesh.SecondOrderLinear", 0)
    try:
        choose_floor(surfaces)
        try:
            gmsh.model.mesh.generate(3)
        except Exception as error:  # noqa: BLE001 - mesh the surfaces first, rescuing any that fail
            log(f"3D mesh in one go failed ({error}); meshing the surfaces first")
            gmsh.model.mesh.clear()
            surfaces.generate()
            gmsh.model.mesh.generate(3)
        gmsh.model.mesh.setOrder(2)
    except Exception as error:  # noqa: BLE001
        raise HelperError(
            "MeshingFailed",
            f"Gmsh could not mesh the part: {error}",
            "Try a smaller mesh size, remove tiny features (sliver faces, short edges) or repair the CAD.",
        ) from error
    straighten_poor()


def straighten_poor() -> None:
    """Move the midside nodes of badly curved elements back onto their straight edges.

    Curving midside nodes onto the CAD surface can fold a coarse element on a tight curve. A
    straight-sided tet is as good as the linear mesh it came from; the cost is that its edges on a
    curved face follow the chord instead of the surface. Neighbours share those nodes and can fold
    in turn, so this repeats until no curved element is left below the threshold.

    This replaces Gmsh's high-order optimizer, which is not deterministic: it orders its work by
    heap address, so the same input gave different meshes run to run (SimJEB bracket 379: 11 nodes
    moved by 1e-14 mm, even on one thread), and the singularity check and caching need the same
    mesh every time. Straightening is deterministic, faster, and on the SimJEB brackets and the
    real-CAD fixtures leaves an equal or better minimum quality.
    """
    straightened: set[int] = set()
    for _ in range(STRAIGHTEN_PASSES):
        tags, nodes = gmsh.model.mesh.getElementsByType(TET10)
        quality = np.asarray(gmsh.model.mesh.getElementQualities(tags.tolist(), "minSICN"))
        poor = [i for i in np.flatnonzero(quality < CURVED_SICN_MIN) if int(tags[i]) not in straightened]
        if not poor:
            return
        log(f"straightening {len(poor)} curved elements below quality {CURVED_SICN_MIN}")
        straightened.update(int(tags[i]) for i in poor)
        elements = np.asarray(nodes, dtype=np.int64).reshape(-1, 10)[poor]
        corners = elements[:, GMSH_MIDSIDE_CORNERS]
        for midside, (a, b) in zip(elements[:, 4:].reshape(-1), corners.reshape(-1, 2)):
            pa = np.asarray(gmsh.model.mesh.getNode(int(a))[0])
            pb = np.asarray(gmsh.model.mesh.getNode(int(b))[0])
            gmsh.model.mesh.setNode(int(midside), ((pa + pb) / 2).tolist(), [])


def face_keys(corners: np.ndarray, base: int) -> np.ndarray:
    s = np.sort(corners, axis=1).astype(np.int64)
    return (s[:, 0] * base + s[:, 1]) * base + s[:, 2]


def build(request: dict[str, Any]) -> dict[str, Any]:
    step_path = require(request, "stepPath", str)
    work_dir = require(request, "workDir", str)
    global_size = float(require(request, "globalSize", (int, float)))
    refinements = require(request, "refinements", list)
    if global_size <= 0:
        raise HelperError("BadRequest", "globalSize must be positive.", "Pass a mesh size in mm, such as 2.")

    fail_below = {parse_tag(f): float(v) for f, v in request.get("failSurfaces", {}).items()}

    volumes = load_step(step_path).volumes
    surfaces = {tag for _, tag in gmsh.model.getEntities(2)}
    mesher = SurfaceMesher(apply_sizing(global_size, refinements, surfaces), fail_below)
    generate(mesher)

    node_tags, coords, _ = gmsh.model.mesh.getNodes()
    coords = np.asarray(coords, dtype=float).reshape(-1, 3)
    node_tags = np.asarray(node_tags, dtype=np.int64)

    tet_tags_list, tet_nodes_list = [], []
    for v in volumes:
        etags, enodes = gmsh.model.mesh.getElementsByType(TET10, v)
        tet_tags_list.append(np.asarray(etags, dtype=np.int64))
        tet_nodes_list.append(np.asarray(enodes, dtype=np.int64).reshape(-1, 10))
    tet_tags = np.concatenate(tet_tags_list)
    tets_by_tag = np.concatenate(tet_nodes_list)[:, GMSH_TO_CCX]
    if len(tet_tags) == 0:
        raise HelperError("MeshingFailed", "Gmsh produced no tetrahedra.", "Check that the part is a closed solid.")

    # Renumber nodes 0..N-1 over the nodes used by tetrahedra.
    used = np.unique(tets_by_tag)
    max_tag = int(max(node_tags.max(), used.max())) + 1
    coord_by_tag = np.zeros((max_tag, 3))
    coord_by_tag[node_tags] = coords
    index_of_tag = np.full(max_tag, -1, dtype=np.int64)
    index_of_tag[used] = np.arange(len(used))
    nodes = coord_by_tag[used]
    elements = index_of_tag[tets_by_tag]

    p = nodes[elements[:, :4]]
    signed = np.einsum("ij,ij->i", np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), p[:, 3] - p[:, 0])
    flipped = signed < 0
    if flipped.any():
        log(f"reordering {int(flipped.sum())} negatively oriented tetrahedra")
        elements[flipped] = elements[flipped][:, CCX_MIRROR]

    # Table of all tet faces keyed by their sorted corner indices.
    base = len(nodes) + 1
    all_faces = elements[:, CCX_FACES[:, :3]].reshape(-1, 3)
    keys = face_keys(all_faces, base)
    order = np.argsort(keys, kind="stable")
    sorted_keys = keys[order]

    face_nodes_blob: list[np.ndarray] = []
    face_elem_blob: list[np.ndarray] = []
    surface_tris: list[np.ndarray] = []
    face_layout = []
    node_offset = 0
    elem_face_offset = 0
    for s in sorted(surfaces):
        tri_tags, tri_nodes = gmsh.model.mesh.getElementsByType(TRI6, s)
        tri = index_of_tag[np.asarray(tri_nodes, dtype=np.int64).reshape(-1, 6)]
        if (tri < 0).any():
            raise HelperError(
                "MeshingFailed",
                f"Surface mesh of {face_id(s)} is not attached to the volume mesh.",
                "The part may contain an internal or dangling face; repair the CAD.",
            )
        tri_keys = face_keys(tri[:, :3], base)
        pos = np.searchsorted(sorted_keys, tri_keys)
        pos = np.minimum(pos, len(sorted_keys) - 1)
        if not np.array_equal(sorted_keys[pos], tri_keys):
            raise HelperError(
                "MeshingFailed",
                f"Surface triangles of {face_id(s)} do not match tetrahedron faces.",
                "The mesh is not conformal; try another mesh size or repair the CAD.",
            )
        flat = order[pos]
        elem = flat // 4
        local = flat % 4
        pairs = np.stack([elem, local + 1], axis=1).astype(np.uint32)
        # Outward-wound skin triangles: reverse the inward CalculiX face ordering.
        ccx_face_nodes = elements[elem[:, None], CCX_FACES[local]]
        surface_tris.append(ccx_face_nodes[:, [0, 2, 1, 5, 4, 3]])
        face_set = np.unique(tri).astype(np.uint32)
        face_nodes_blob.append(face_set)
        face_elem_blob.append(pairs.reshape(-1))
        face_layout.append(
            {
                "faceId": face_id(s),
                "nodesStart": node_offset,
                "nodesLength": int(face_set.size),
                "elementFacesStart": elem_face_offset,
                "elementFacesLength": int(pairs.shape[0]),
            }
        )
        node_offset += int(face_set.size)
        elem_face_offset += int(pairs.shape[0])

    qualities = np.asarray(gmsh.model.mesh.getElementQualities(tet_tags.tolist(), "minSICN"), dtype=float)
    worst = np.argsort(qualities, kind="stable")[:WORST_COUNT]
    centroids = nodes[elements[worst, :4]].mean(axis=1)

    arrays = [
        ("nodes", nodes.astype(np.float64)),
        ("elements", elements.astype(np.uint32)),
        ("surfaceTriangles", np.concatenate(surface_tris).astype(np.uint32)),
        ("faceNodes", np.concatenate(face_nodes_blob).astype(np.uint32)),
        ("faceElementFaces", np.concatenate(face_elem_blob).astype(np.uint32)),
    ]
    os.makedirs(work_dir, exist_ok=True)
    mesh_path = os.path.join(work_dir, "mesh.bin")
    layout = {}
    offset = 0
    with open(mesh_path, "wb") as fh:
        for name, array in arrays:
            data = np.ascontiguousarray(array).tobytes()
            layout[name] = {"offset": offset, "length": int(array.size)}
            fh.write(data)
            offset += len(data)
    log(f"meshed {len(elements)} C3D10 elements, {len(nodes)} nodes, min SICN {qualities.min():.3f}")
    return {
        "path": mesh_path,
        "surfaceFixes": [fix.describe() for _, fix in sorted(mesher.fixes.items())],
        "layout": layout,
        "faces": face_layout,
        "quality": {
            "elements": int(len(elements)),
            "nodes": int(len(nodes)),
            "minSICN": float(qualities.min()),
            "meanSICN": float(qualities.mean()),
            "fractionBelow02": float(np.mean(qualities < POOR_SICN)),
            "worst": [
                {"sicn": float(qualities[i]), "centroid": [float(x) for x in c]} for i, c in zip(worst, centroids)
            ],
        },
    }


if __name__ == "__main__":
    serve(build)
