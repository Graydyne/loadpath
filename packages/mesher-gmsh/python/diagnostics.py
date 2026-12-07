"""Import diagnostics: what is wrong with a part's B-rep, face by face, before anything is meshed.

The checks follow the defect classes the CAD-repair literature names as the ones that break
meshing (Barequet and Kumar 1997, "Repairing CAD models"; Bischoff and Kobbelt 2005, "Structure
preserving CAD model repair"; Mezentsev and Woehler 1999, "Methods and algorithms of automated CAD
repair for incremental surface meshing"): free edges (a hole in the shell), gaps (faces that share
an edge but do not meet along it), sliver faces, tiny edges and faces that pass through each other.

Thresholds scale with the part, from its bounding-box diagonal D: the automatic element is D / 40,
and a sliver or a tiny edge is a hundredth of that. A gap is wider than 1e-4 D (25 um on a 250 mm
part), well above the 1e-7 mm OpenCASCADE works to and the 1e-3 mm most exporters write.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import gmsh
import numpy as np

from common import body_id, edge_id, edge_uses, face_id, is_degenerate, log

TINY_FRACTION = 1 / 4000
GAP_FRACTION = 1e-4
MAX_ISSUES_PER_KIND = 20
# Points per edge where the distance to each of its faces is measured.
GAP_SAMPLES = (0.25, 0.5, 0.75)
# Self-intersection test on the display triangulation: it stops after this many seconds and says so.
INTERSECTION_BUDGET_S = 20.0
# Barycentric and segment-parameter margin: a crossing this close to an edge is a touch, not a crossing.
MARGIN = 1e-6
CHUNK = 200_000


@dataclass(frozen=True)
class Limits:
    tiny_edge: float
    sliver_width: float
    gap: float

    @staticmethod
    def for_diagonal(diagonal: float) -> "Limits":
        return Limits(TINY_FRACTION * diagonal, TINY_FRACTION * diagonal, GAP_FRACTION * diagonal)

    def describe(self) -> dict[str, float]:
        return {"tinyEdge": self.tiny_edge, "sliverWidth": self.sliver_width, "gap": self.gap}


def curve_faces(surfaces: list[int]) -> dict[int, list[int]]:
    faces: dict[int, list[int]] = {}
    for s in surfaces:
        for _, c in gmsh.model.getBoundary([(2, s)], combined=False, oriented=False):
            faces.setdefault(abs(c), [])
            if s not in faces[abs(c)]:
                faces[abs(c)].append(s)
    return faces


def free_edges(surfaces: list[int], faces: dict[int, list[int]]) -> list[dict[str, Any]]:
    uses = edge_uses(surfaces)
    found = [
        {"kind": "free-edge", "edge": edge_id(c), "face": face_id(faces[c][0]), "length": gmsh.model.occ.getMass(1, c)}
        for c, n in sorted(uses.items())
        if n == 1
    ]
    return sorted(found, key=lambda i: -i["length"])


def gaps(faces: dict[int, list[int]], limit: float) -> list[dict[str, Any]]:
    found = []
    for c, fs in sorted(faces.items()):
        if len(fs) != 2 or is_degenerate(c):
            continue
        lo, hi = gmsh.model.getParametrizationBounds(1, c)
        ts = [lo[0] + t * (hi[0] - lo[0]) for t in GAP_SAMPLES]
        points = np.asarray(gmsh.model.getValue(1, c, ts), dtype=float).reshape(-1, 3)
        widest = 0.0
        for s in fs:
            closest, _ = gmsh.model.getClosestPoint(2, s, points.reshape(-1).tolist())
            widest = max(widest, float(np.linalg.norm(np.asarray(closest).reshape(-1, 3) - points, axis=1).max()))
        if widest > limit:
            found.append({"kind": "gap", "edge": edge_id(c), "faces": [face_id(fs[0]), face_id(fs[1])], "gap": widest})
    return sorted(found, key=lambda i: -i["gap"])


def slivers(surfaces: list[int], limit: float) -> list[dict[str, Any]]:
    found = []
    for s in surfaces:
        area = float(gmsh.model.occ.getMass(2, s))
        boundary = [abs(c) for _, c in gmsh.model.getBoundary([(2, s)], combined=False, oriented=False)]
        # A seam (a periodic face's cut) is listed twice and is not an edge of the face's outline.
        outline = [c for c in set(boundary) if boundary.count(c) == 1]
        perimeter = sum(float(gmsh.model.occ.getMass(1, c)) for c in outline)
        if perimeter <= 0:
            continue
        width = 2 * area / perimeter
        if width < limit:
            found.append({"kind": "sliver-face", "face": face_id(s), "width": width, "area": area})
    return sorted(found, key=lambda i: i["width"])


def tiny_edges(faces: dict[int, list[int]], limit: float) -> list[dict[str, Any]]:
    found = []
    for c, fs in sorted(faces.items()):
        if is_degenerate(c):
            continue
        length = float(gmsh.model.occ.getMass(1, c))
        if length < limit:
            found.append({"kind": "tiny-edge", "edge": edge_id(c), "faces": [face_id(s) for s in fs], "length": length})
    return sorted(found, key=lambda i: i["length"])


def segments_cross(seg: np.ndarray, tri: np.ndarray) -> np.ndarray:
    """Per row: does segment (2 x 3) pass through the inside of triangle (3 x 3)? (Moller-Trumbore)"""
    origin, direction = seg[:, 0], seg[:, 1] - seg[:, 0]
    e1, e2 = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
    p = np.cross(direction, e2)
    det = np.einsum("ij,ij->i", e1, p)
    ok = np.abs(det) > 1e-12 * np.linalg.norm(e1, axis=1) * np.linalg.norm(e2, axis=1) * np.linalg.norm(direction, axis=1)
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    s = origin - tri[:, 0]
    u = np.einsum("ij,ij->i", s, p) * inv
    q = np.cross(s, e1)
    v = np.einsum("ij,ij->i", direction, q) * inv
    t = np.einsum("ij,ij->i", e2, q) * inv
    m = MARGIN
    return ok & (u > m) & (v > m) & (u + v < 1 - m) & (t > m) & (t < 1 - m)


def boxes_of(points: np.ndarray, items: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    corners = points[items]
    return corners.min(axis=1), corners.max(axis=1)


def faces_cross(a: tuple[np.ndarray, np.ndarray], b: tuple[np.ndarray, np.ndarray]) -> bool:
    """Whether an edge of one triangulated face passes through a triangle of the other."""
    for (pa, ta), (pb, tb) in ((a, b), (b, a)):
        edges = np.unique(np.sort(np.concatenate([ta[:, [0, 1]], ta[:, [1, 2]], ta[:, [2, 0]]]), axis=1), axis=0)
        lo_t, hi_t = boxes_of(pb, tb)
        lo_e, hi_e = boxes_of(pa, edges)
        near_e = np.all((hi_e >= lo_t.min(axis=0)) & (lo_e <= hi_t.max(axis=0)), axis=1)
        near_t = np.all((hi_t >= lo_e.min(axis=0)) & (lo_t <= hi_e.max(axis=0)), axis=1)
        e_idx, t_idx = np.flatnonzero(near_e), np.flatnonzero(near_t)
        if len(e_idx) == 0 or len(t_idx) == 0:
            continue
        step = max(1, CHUNK // len(t_idx))
        for start in range(0, len(e_idx), step):
            ei = e_idx[start : start + step]
            ii, jj = np.meshgrid(ei, t_idx, indexing="ij")
            ii, jj = ii.reshape(-1), jj.reshape(-1)
            overlap = np.all((hi_e[ii] >= lo_t[jj]) & (lo_e[ii] <= hi_t[jj]), axis=1)
            ii, jj = ii[overlap], jj[overlap]
            if len(ii) and segments_cross(pa[edges[ii]], pb[tb[jj]]).any():
                return True
    return False


def self_intersections(
    triangulations: dict[int, tuple[np.ndarray, np.ndarray]], faces: dict[int, list[int]]
) -> tuple[list[dict[str, Any]], bool]:
    """Pairs of faces sharing no edge or corner whose display triangulations pass through each
    other. Returns the pairs and whether every candidate pair was checked within the time budget."""
    touching: set[tuple[int, int]] = set()
    corners: dict[int, set[int]] = {}
    for c, fs in faces.items():
        for i in fs:
            for j in fs:
                touching.add((i, j))
        for _, p in gmsh.model.getBoundary([(1, c)], oriented=False):
            corners.setdefault(abs(p), set()).update(fs)
    for fs in corners.values():
        for i in fs:
            for j in fs:
                touching.add((i, j))
    tags = sorted(triangulations)
    lo = np.array([triangulations[t][0].min(axis=0) for t in tags])
    hi = np.array([triangulations[t][0].max(axis=0) for t in tags])
    order = np.argsort(lo[:, 0])
    found: list[dict[str, Any]] = []
    started = time.monotonic()
    for k, i in enumerate(order):
        for j in order[k + 1 :]:
            if lo[j, 0] > hi[i, 0]:
                break
            a, b = tags[i], tags[j]
            if (a, b) in touching or np.any(lo[i] > hi[j]) or np.any(lo[j] > hi[i]):
                continue
            if time.monotonic() - started > INTERSECTION_BUDGET_S:
                return found, False
            if faces_cross(triangulations[a], triangulations[b]):
                found.append({"kind": "self-intersection", "faces": [face_id(min(a, b)), face_id(max(a, b))]})
    return found, True


def joined_bodies(face_volumes: dict[int, list[int]]) -> list[list[int]]:
    """Groups of two or more volumes that share a face: bodies that touched in the file and that
    load_step's fragment joined, so they mesh with shared nodes (bonded). Sorted, for a stable report."""
    parent: dict[int, int] = {}

    def root(v: int) -> int:
        while parent.setdefault(v, v) != v:
            v = parent[v]
        return v

    for volumes in face_volumes.values():
        for other in volumes[1:]:
            parent[root(other)] = root(volumes[0])
    groups: dict[int, list[int]] = {}
    for v in {v for vs in face_volumes.values() for v in vs}:
        groups.setdefault(root(v), []).append(v)
    return sorted(sorted(g) for g in groups.values() if len(g) > 1)


def import_report(
    surfaces: list[int],
    diagonal: float,
    triangulations: dict[int, tuple[np.ndarray, np.ndarray]],
    repairs: list[dict[str, Any]],
    closed: bool,
    untriangulated: list[int],
    joined: list[list[int]],
) -> dict[str, Any]:
    """The import report (contracts ImportReport): repairs, issues by kind, counts, thresholds.

    `untriangulated`: faces OpenCASCADE could not triangulate; their stand-in triangles are left
    out of the self-intersection check, where they would cross faces the real surface does not.
    """
    limits = Limits.for_diagonal(diagonal)
    faces = curve_faces(surfaces)
    drawn = {s: t for s, t in triangulations.items() if s not in untriangulated}
    crossings, complete = self_intersections(drawn, faces)
    if not complete:
        log(f"self-intersection check stopped after {INTERSECTION_BUDGET_S:.0f} s; the pairs left are not checked")
    by_kind = {
        "free-edge": free_edges(surfaces, faces),
        "gap": gaps(faces, limits.gap),
        "sliver-face": slivers(surfaces, limits.sliver_width),
        "tiny-edge": tiny_edges(faces, limits.tiny_edge),
        "self-intersection": crossings,
        "untriangulated-face": [{"kind": "untriangulated-face", "face": face_id(s)} for s in untriangulated],
    }
    return {
        "closed": closed,
        "repairs": repairs,
        "issues": [issue for issues in by_kind.values() for issue in issues[:MAX_ISSUES_PER_KIND]],
        "counts": {kind: len(issues) for kind, issues in by_kind.items() if issues},
        "limits": limits.describe(),
        "joined": [[body_id(v) for v in group] for group in joined],
    }
