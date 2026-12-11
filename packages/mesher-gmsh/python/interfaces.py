"""Where the bodies of an assembly meet or nearly meet (docs/specs/assemblies/02-connection-detection.md).

One interface per pair of bodies, classified by its shape:

- coincident: faces the fragment made shared (the bodies mesh with shared nodes), coaxial when
  they are one cylinder;
- overlap: the bodies share volume (spec 01 left them unfused); coaxial when a shaft is larger
  than its bore, with the interference from the B-rep radii;
- parallelGap, coaxial, line, point: bodies apart by no more than five times the proposal reach,
  from OpenCASCADE distance queries between their faces.

The detector is deterministic code, never a learned model. Pairs are pruned by bounding box first;
past the time budget the remaining pairs are reported unchecked, never guessed.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Any

import gmsh
import numpy as np

from common import body_id, face_id, log

# Faces facing each other: normals opposite within 2 degrees.
FACING_COS = math.cos(math.radians(2.0))
# One axis: directions within 0.5 degrees, and the axes within 0.01 mm of each other.
AXIS_COS = math.cos(math.radians(0.5))
AXIS_OFFSET_MM = 0.01
BUDGET_S = 10.0
# Bodies within this many proposal reaches are listed ("near, not connected" past one reach).
NEAR_REACHES = 5.0
# Precedence when one pair of bodies meets in several ways: the interface is the strongest.
SHAPE_RANK = {"parallelGap": 0, "coaxial": 1, "line": 2, "point": 3}


def proposal_reach(diagonal: float) -> float:
    """How far apart two bodies can be for Loadpath to propose joining them, mm (DECISIONS.md)."""
    return max(0.05, 0.002 * diagonal)


@dataclass
class FacePair:
    shape: str
    a: int
    b: int
    distance: float
    area: float
    axis: dict[str, Any] | None = None


@dataclass
class Found:
    bodies: tuple[int, int]
    shape: str
    faces: tuple[list[int], list[int]] = field(default_factory=lambda: ([], []))
    area: float = 0.0
    extra: dict[str, Any] = field(default_factory=dict)

    def describe(self, index: int) -> dict[str, Any]:
        return {
            "id": f"i{index}",
            "bodies": [body_id(self.bodies[0]), body_id(self.bodies[1])],
            "faces": [[face_id(s) for s in sorted(set(fs))] for fs in self.faces],
            "shape": self.shape,
            "area": round(self.area, 6),
            **self.extra,
        }


def grown_box_overlap(a: list[float], b: list[float], grow: float) -> bool:
    """Whether two boxes (xmin, ymin, zmin, xmax, ymax, zmax), each grown by `grow`, intersect."""
    return all(a[k] - grow <= b[k + 3] and b[k] - grow <= a[k + 3] for k in range(3))


def unit(v: Any) -> np.ndarray:
    a = np.asarray(v, dtype=float)
    n = float(np.linalg.norm(a))
    return a / n if n > 0 else a


def same_axis(p: dict[str, Any], q: dict[str, Any]) -> bool:
    dp, dq = unit(p["direction"]), unit(q["direction"])
    if abs(float(np.dot(dp, dq))) < AXIS_COS:
        return False
    offset = np.asarray(q["origin"], dtype=float) - np.asarray(p["origin"], dtype=float)
    across = offset - float(np.dot(offset, dp)) * dp
    return float(np.linalg.norm(across)) <= AXIS_OFFSET_MM


# The facing area is counted on sub-triangles about this share of the face's size across, so an
# outline that cuts a large display triangle is still measured to within a few percent.
FACING_DIVISIONS = 40
FACING_MAX_POINTS = 6_000


def sub_triangles(p: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Centroids and areas of the triangles `p` (n, 3, 3), each split into a k x k grid."""
    span = float(np.linalg.norm(p.reshape(-1, 3).max(axis=0) - p.reshape(-1, 3).min(axis=0)))
    target = max(span / FACING_DIVISIONS, 1e-9)
    centroids: list[np.ndarray] = []
    areas: list[np.ndarray] = []
    for a, b, c in p:
        longest = max(np.linalg.norm(b - a), np.linalg.norm(c - b), np.linalg.norm(a - c))
        k = max(1, min(int(np.ceil(longest / target)), int(np.sqrt(FACING_MAX_POINTS / len(p))) or 1))
        area = float(np.linalg.norm(np.cross(b - a, c - a))) / 2 / (k * k)
        u, v = b - a, c - a
        for i in range(k):
            for j in range(k - i):
                # The upright sub-triangle at (i, j) and, but on the last row, the inverted one.
                centroids.append(a + (u * (i + 1 / 3) + v * (j + 1 / 3)) / k)
                areas.append(np.asarray(area))
                if i + j < k - 1:
                    centroids.append(a + (u * (i + 2 / 3) + v * (j + 2 / 3)) / k)
                    areas.append(np.asarray(area))
    return np.asarray(centroids), np.asarray(areas, dtype=float)


def facing_area(fa: int, fb: int, gap: float, sampler_a: Any, normal_a: np.ndarray) -> float:
    """Area of face `fa` whose points, moved `gap` along its outward normal, land on face `fb`.

    A piece of `fa` counts when its centroid's closest point on `fb` is `gap` away straight along
    the normal: the overlap of the two outlines on the plane.
    """
    centroids, areas = sub_triangles(sampler_a.points[sampler_a.triangles])
    closest, _ = gmsh.model.getClosestPoint(2, fb, centroids.reshape(-1).tolist())
    step = np.asarray(closest, dtype=float).reshape(-1, 3) - centroids
    along = step @ normal_a
    across = np.linalg.norm(step - np.outer(along, normal_a), axis=1)
    slack = 1e-3 * max(gap, 1e-3)
    hits = (np.abs(along - gap) <= slack) & (across <= slack)
    # The closest point can lie on the surface beyond the face's outline: keep those inside it.
    points = np.asarray(closest, dtype=float).reshape(-1, 3)
    inside = np.array(
        [bool(hit) and gmsh.model.isInside(2, fb, points[k].tolist()) > 0 for k, hit in enumerate(hits)]
    )
    return float(areas[inside].sum()) if len(areas) > 0 else 0.0


def behind(plane: dict[str, Any], other: dict[str, Any]) -> bool:
    """Whether `other` lies on the inner side of `plane` (its centroid not in front of the face)."""
    offset = np.asarray(other["centroid"], dtype=float) - np.asarray(plane["centroid"], dtype=float)
    return float(np.dot(offset, unit(plane["normal"]))) <= 0.0


def classify_faces(fa: int, fb: int, distance: float, infos: dict[int, dict[str, Any]], samplers: dict[int, Any]) -> FacePair | None:
    """How two faces of different bodies meet; None when they touch but cannot press on each other.

    Two planes that touch without facing (coplanar, or square to each other at a shared edge), and a
    plane touching a curved face from behind, share only an edge or a point no force can cross: in a
    symmetry model every symmetry plane touches every other at the axis. Kept, they outranked the
    curved face's true point of touch and left the contact pair without a face that presses (the
    Hertz sphere never closed; benchmarks/spikes/assemblies/press-point-contact).
    """
    ia, ib = infos[fa], infos[fb]
    ka, kb = ia["kind"], ib["kind"]
    if ka == "plane" and kb == "plane":
        na, nb = unit(ia["normal"]), unit(ib["normal"])
        if float(np.dot(na, nb)) <= -FACING_COS:
            area = facing_area(fa, fb, distance, samplers[fa], na)
            if area > 0:
                return FacePair("parallelGap", fa, fb, distance, area)
        if distance == 0:
            return None
        return FacePair("point", fa, fb, distance, 0.0)
    if distance == 0 and ((ka == "plane" and behind(ia, ib)) or (kb == "plane" and behind(ib, ia))):
        return None
    if ka == "cylinder" and kb == "cylinder" and same_axis(ia["axis"], ib["axis"]):
        bore, shaft = (ia, ib) if ia["concave"] else (ib, ia)
        if bore["concave"] and not shaft["concave"] and bore["radius"] > shaft["radius"]:
            return FacePair("coaxial", fa, fb, bore["radius"] - shaft["radius"], min(ia["area"], ib["area"]), bore["axis"])
    if {ka, kb} <= {"plane", "cylinder"} and "cylinder" in (ka, kb):
        return FacePair("line", fa, fb, distance, 0.0)
    return FacePair("point", fa, fb, distance, 0.0)


def coincident(pair: tuple[int, int], shared: list[int], infos: dict[int, dict[str, Any]]) -> Found:
    found = Found(pair, "coincident")
    for s in shared:
        found.faces[0].append(s)
        found.faces[1].append(s)
        found.area += float(infos[s]["area"])
    axes = [infos[s].get("axis") for s in shared if infos[s]["kind"] == "cylinder"]
    if axes and len(axes) == len(shared) and all(axes[0] is not None and a is not None and same_axis(axes[0], a) for a in axes):
        found.extra["axis"] = axes[0]
    return found


def overlap(pair: tuple[int, int], volume: float, faces_of: dict[int, list[int]], infos: dict[int, dict[str, Any]]) -> Found:
    """An overlap, with the shaft and bore faces and the interference when it is a press fit."""
    a, b = pair
    found = Found(pair, "overlap", extra={"volume": round(volume, 6)})
    best: tuple[float, int, int, dict[str, Any]] | None = None
    for fa in faces_of[a]:
        for fb in faces_of[b]:
            ia, ib = infos[fa], infos[fb]
            if ia["kind"] != "cylinder" or ib["kind"] != "cylinder" or not same_axis(ia["axis"], ib["axis"]):
                continue
            if ia["concave"] == ib["concave"]:
                continue
            bore, shaft = (ia, ib) if ia["concave"] else (ib, ia)
            depth = float(shaft["radius"]) - float(bore["radius"])
            if depth > 0 and (best is None or depth < best[0]):
                best = (depth, fa, fb, bore["axis"])
    if best is not None:
        depth, fa, fb, axis = best
        found.faces[0].append(fa)
        found.faces[1].append(fb)
        found.area = min(float(infos[fa]["area"]), float(infos[fb]["area"]))
        found.extra.update({"axis": axis, "depth": round(depth, 9)})
        return found
    box_a = gmsh.model.occ.getBoundingBox(3, a)
    box_b = gmsh.model.occ.getBoundingBox(3, b)
    found.faces[0].extend(s for s in faces_of[a] if grown_box_overlap(face_box(infos[s]), list(box_b), 0.0))
    found.faces[1].extend(s for s in faces_of[b] if grown_box_overlap(face_box(infos[s]), list(box_a), 0.0))
    return found


def face_box(info: dict[str, Any]) -> list[float]:
    return [*info["bbox"]["min"], *info["bbox"]["max"]]


def near(pair: tuple[int, int], faces_of: dict[int, list[int]], infos: dict[int, dict[str, Any]], samplers: dict[int, Any], reach: float) -> Found | None:
    """The interface of two bodies that do not share faces or volume, or None when they are far apart."""
    a, b = pair
    distance, *_ = gmsh.model.occ.getDistance(3, a, 3, b)
    if distance < 0:
        raise ValueError(f"OpenCASCADE could not measure the distance between {body_id(a)} and {body_id(b)}")
    if distance > reach:
        return None
    pairs: list[FacePair] = []
    for fa in faces_of[a]:
        for fb in faces_of[b]:
            if not grown_box_overlap(face_box(infos[fa]), face_box(infos[fb]), reach):
                continue
            d, *_ = gmsh.model.occ.getDistance(2, fa, 2, fb)
            if d < 0:
                log(f"warning: could not measure the distance between {face_id(fa)} and {face_id(fb)}")
                continue
            if d <= max(reach, distance + 1e-9):
                p = classify_faces(fa, fb, max(float(d), 0.0), infos, samplers)
                if p is not None:
                    pairs.append(p)
    if not pairs:
        return None
    best = min(SHAPE_RANK[p.shape] for p in pairs)
    chosen = [p for p in pairs if SHAPE_RANK[p.shape] == best]
    shape = chosen[0].shape
    found = Found(pair, shape)
    for p in chosen:
        found.faces[0].append(p.a)
        found.faces[1].append(p.b)
        found.area += p.area
    gap = min(p.distance for p in chosen)
    if shape == "coaxial":
        found.extra.update({"axis": chosen[0].axis, "radialGap": round(gap, 9)})
    else:
        found.extra["distance"] = round(gap, 9)
    return found


def find_interfaces(
    volumes: list[int],
    face_volumes: dict[int, list[int]],
    infos: dict[int, dict[str, Any]],
    samplers: dict[int, Any],
    overlaps: list[tuple[int, int, float]],
    diagonal: float,
    budget_s: float = BUDGET_S,
) -> tuple[list[dict[str, Any]], list[list[str]]]:
    """Every interface between `volumes`, in body-pair order, and the pairs left unchecked."""
    if len(volumes) < 2:
        return [], []
    reach = NEAR_REACHES * proposal_reach(diagonal)
    faces_of: dict[int, list[int]] = {v: [] for v in volumes}
    shared: dict[tuple[int, int], list[int]] = {}
    for s, vs in face_volumes.items():
        for v in vs:
            faces_of.setdefault(v, []).append(s)
        if len(vs) == 2:
            shared.setdefault((min(vs), max(vs)), []).append(s)
    overlapping = {(min(a, b), max(a, b)): volume for a, b, volume in overlaps}
    boxes = {v: list(gmsh.model.occ.getBoundingBox(3, v)) for v in volumes}
    started = time.monotonic()
    found: list[Found] = []
    unchecked: list[list[str]] = []
    ordered = sorted(volumes)
    for i, a in enumerate(ordered):
        for b in ordered[i + 1 :]:
            pair = (a, b)
            if pair in shared:
                found.append(coincident(pair, shared[pair], infos))
            elif pair in overlapping:
                found.append(overlap(pair, overlapping[pair], faces_of, infos))
            elif grown_box_overlap(boxes[a], boxes[b], reach):
                if time.monotonic() - started > budget_s:
                    unchecked.append([body_id(a), body_id(b)])
                    continue
                try:
                    hit = near(pair, faces_of, infos, samplers, reach)
                except ValueError as error:
                    log(f"warning: {error}; the pair is reported unchecked")
                    unchecked.append([body_id(a), body_id(b)])
                    continue
                if hit is not None:
                    found.append(hit)
    if unchecked:
        log(f"warning: {len(unchecked)} body pairs were not checked for contact within {budget_s:.0f} s")
    return [f.describe(k + 1) for k, f in enumerate(found)], unchecked
