"""Imprint patches (a disc or a rectangle on one flat face) into the model before meshing.

A support or load on part of a face needs that part to be faces of its own in the mesh. Each
patch is drawn as a planar surface on its host face and the volumes are fragmented with it
(OpenCASCADE's general fuse), which splits the host face along the patch's outline. Faces the
patches do not touch get their tags back afterwards (`restore_tags`), so face ids still match the
import. The host face's id stands for all of its pieces in the output, and each patch
gets its own region, keyed by the patch's key.

Request entry: {"key": str, "face": "f12", "center": [x, y, z], "u": [...], "v": [...],
                "normal": [...], "shape": {"kind": "disc", "radius": r}
                                        | {"kind": "rectangle", "width": w, "height": h}
                                        | {"kind": "annulus", "inner": r1, "outer": r2}}
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import gmsh
import numpy as np

from common import HelperError, face_id, log, model_diagonal, parse_tag


@dataclass(frozen=True)
class Patch:
    key: str
    host: int
    center: np.ndarray
    u: np.ndarray
    v: np.ndarray
    normal: np.ndarray
    kind: str
    a: float  # radius, half the width, or an annulus's outer radius
    b: float  # radius, half the height, or an annulus's inner radius

    def inside(self, p: np.ndarray, tolerance: float) -> bool:
        d = p - self.center
        x, y = float(d @ self.u), float(d @ self.v)
        if self.kind == "disc":
            return float(np.hypot(x, y)) <= self.a + tolerance
        if self.kind == "annulus":
            return self.b - tolerance <= float(np.hypot(x, y)) <= self.a + tolerance
        return abs(x) <= self.a + tolerance and abs(y) <= self.b + tolerance

    def on_plane(self, p: np.ndarray, tolerance: float) -> bool:
        return abs(float((p - self.center) @ self.normal)) <= tolerance


def parse_patch(entry: dict[str, Any]) -> Patch:
    shape = entry["shape"]
    kind = shape["kind"]
    if kind == "disc":
        a = b = float(shape["radius"])
    elif kind == "rectangle":
        a, b = float(shape["width"]) / 2, float(shape["height"]) / 2
    elif kind == "annulus":
        # Round a hole already in the face (a bolt head's bearing ring): the hole is its inside.
        a, b = float(shape["outer"]), float(shape["inner"])
        if not a > b:
            raise HelperError("BadRequest", "An annulus needs an outer radius larger than its inner one.", "Give inner < outer in mm.")
    else:
        raise HelperError("BadRequest", f"Unknown patch shape '{kind}'.", "Use a disc or a rectangle.")
    if not (a > 0 and b > 0):
        raise HelperError("BadRequest", "A patch needs a positive size.", "Give a radius or sides in mm.")
    vec = lambda k: np.asarray(entry[k], dtype=float)  # noqa: E731
    return Patch(str(entry["key"]), parse_tag(entry["face"]), vec("center"), vec("u"), vec("v"), vec("normal"), kind, a, b)


def boundary_samples(surface: int) -> np.ndarray:
    """Points on a surface's boundary: its corners and the middle of each boundary curve.

    A piece lies inside a patch when all of these do; its centre of mass would not do (the rest of
    a face around a centred disc has its centre of mass inside the disc).
    """
    model = gmsh.model
    points = []
    for _, curve in model.getBoundary([(2, surface)], combined=False, oriented=False):
        lo, hi = model.getParametrizationBounds(1, abs(curve))
        for t in (lo[0], (lo[0] + hi[0]) / 2, hi[0]):
            points.append(model.getValue(1, abs(curve), [t]))
    return np.asarray(points, dtype=float).reshape(-1, 3)


def signature(surface: int) -> np.ndarray:
    """What identifies a face that a boolean left alone: its centre of mass, area and box."""
    occ = gmsh.model.occ
    return np.concatenate(
        [occ.getCenterOfMass(2, surface), [occ.getMass(2, surface)], gmsh.model.getBoundingBox(2, surface)]
    )


def restore_tags(signatures: dict[int, np.ndarray], tolerance: float) -> set[int]:
    """Give every face the fragment left alone its tag from before, and the new pieces fresh tags.

    OpenCASCADE's fragment renumbers every face of the volumes it cuts, even with
    Geometry.OCCBooleanPreserveNumbering, while face ids must match the import's. Returns the old
    tags restored. New pieces are numbered after the largest old tag, in order of place.
    """
    current = [tag for _, tag in gmsh.model.getEntities(2)]
    seen = {t: signature(t) for t in current}
    offset = max([*current, *signatures]) + 1
    for t in current:
        gmsh.model.setTag(2, t, t + offset)
    restored: dict[int, int] = {}
    for t, sig in seen.items():
        old = next((o for o, s in signatures.items() if np.allclose(s, sig, rtol=1e-6, atol=tolerance)), None)
        if old is not None and old not in restored.values():
            restored[t] = old
    fresh = sorted((t for t in current if t not in restored), key=lambda t: tuple(np.round(seen[t][:3], 6)))
    numbers = dict(restored) | {t: max(signatures) + 1 + i for i, t in enumerate(fresh)}
    for t, number in numbers.items():
        gmsh.model.setTag(2, t + offset, number)
    return set(restored.values())


def snapped(p: Patch, tolerance: float) -> Patch:
    """The patch laid exactly on its host face, and an annulus's inside exactly on the hole edge.

    The request's centre and normal come from the geometry index, rounded: on a face along no global
    axis, a circle a millionth of a millimetre off the face or off the hole's own edge leaves sliver
    faces that Gmsh cannot mesh (a bolt's bearing ring on a skew plate, assemblies spec 09).
    """
    model = gmsh.model
    point, param = model.getClosestPoint(2, p.host, p.center.tolist())
    normal = np.asarray(model.getNormal(p.host, param), dtype=float)
    normal = normal / np.linalg.norm(normal) * (1.0 if float(normal @ p.normal) >= 0 else -1.0)
    center = np.asarray(point, dtype=float)
    u = p.u - (p.u @ normal) * normal
    u = u / np.linalg.norm(u)
    inner = p.b
    if p.kind == "annulus":
        for _, curve in model.getBoundary([(2, p.host)], combined=False, oriented=False):
            c = abs(curve)
            if model.getType(1, c) != "Circle":
                continue
            middle = np.asarray(gmsh.model.occ.getCenterOfMass(1, c), dtype=float)
            radius = gmsh.model.occ.getMass(1, c) / (2 * np.pi)
            if np.linalg.norm(middle - center) <= 1e3 * tolerance and abs(radius - p.b) <= 1e3 * tolerance:
                center, inner = middle, float(radius)
                break
    return Patch(p.key, p.host, center, u, np.cross(normal, u), normal, p.kind, p.a, inner)


def tool_surface(p: Patch) -> int:
    """The patch as an OpenCASCADE planar surface; returns its tag."""
    occ = gmsh.model.occ
    if p.kind == "disc":
        return occ.addDisk(*p.center, p.a, p.a, zAxis=p.normal.tolist(), xAxis=p.u.tolist())
    if p.kind == "annulus":
        loops = [
            occ.addCurveLoop([occ.addCircle(*p.center, r, zAxis=p.normal.tolist(), xAxis=p.u.tolist())])
            for r in (p.a, p.b)
        ]
        return occ.addPlaneSurface(loops)
    corners = [p.center + sx * p.a * p.u + sy * p.b * p.v for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    points = [occ.addPoint(*c) for c in corners]
    lines = [occ.addLine(points[i], points[(i + 1) % 4]) for i in range(4)]
    return occ.addPlaneSurface([occ.addCurveLoop(lines)])


@dataclass
class Imprinted:
    """The model after imprinting: its volumes, and which surfaces stand for which output id."""

    volumes: list[int]
    # Original host tag -> the surfaces it was split into.
    pieces: dict[int, list[int]] = field(default_factory=dict)
    # Patch key -> the surfaces inside it.
    regions: dict[str, list[int]] = field(default_factory=dict)

    def remap_faces(self, faces: list[str]) -> list[str]:
        """Face ids of a refinement, with each split host replaced by its pieces."""
        out: list[str] = []
        for f in faces:
            tag = parse_tag(f)
            out.extend(face_id(t) for t in self.pieces.get(tag, [tag]))
        return out

    def remap_refinements(self, refinements: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {**r, "faces": self.remap_faces(r["faces"])} if r.get("by") != "around" and "faces" in r else r
            for r in refinements
        ]

    def output_groups(self, surfaces: set[int]) -> list[tuple[str, list[int], bool]]:
        """(output id, surfaces, is a patch): every original face, then every patch region."""
        piece_of = {s for group in self.pieces.values() for s in group}
        faces = sorted([s for s in surfaces if s not in piece_of] + list(self.pieces))
        groups = [(face_id(s), sorted(self.pieces.get(s, [s])), False) for s in faces]
        return groups + [(key, sorted(tags), True) for key, tags in self.regions.items()]


def piece_owner(
    patches: list[Patch],
    split: set[int],
    signatures: dict[int, np.ndarray],
    samples: np.ndarray,
    tolerance: float,
) -> int | None:
    """The patched face a new piece came from.

    A piece inside a patch is that patch's host's. Any other piece lies on a host's plane and
    inside that host's old box: two coplanar faces (a flange top split by a web) each hold patches
    of their own, and the plane alone cannot tell them apart.
    """
    centre = samples.mean(axis=0)
    inside = next(
        (
            p.host
            for p in patches
            if p.host in split and p.on_plane(centre, tolerance) and all(p.inside(q, tolerance) for q in samples)
        ),
        None,
    )
    if inside is not None:
        return inside
    for p in patches:
        if p.host not in split or not p.on_plane(centre, tolerance):
            continue
        lo, hi = signatures[p.host][4:7], signatures[p.host][7:10]
        if np.all(samples >= lo - tolerance) and np.all(samples <= hi + tolerance):
            return p.host
    return None


def imprint(entries: list[dict[str, Any]], volumes: list[int]) -> Imprinted:
    """Fragment `volumes` with every patch; no patches leaves the model as it was."""
    if not entries:
        return Imprinted(volumes)
    patches = [parse_patch(e) for e in entries]
    before = {tag for _, tag in gmsh.model.getEntities(2)}
    unknown = sorted({p.host for p in patches} - before)
    if unknown:
        raise HelperError(
            "UnknownFace",
            f"A patch is on faces that are not in this geometry: {', '.join(face_id(t) for t in unknown)}.",
            "Re-import the geometry and set the patch on a face of it again.",
        )
    tolerance = 1e-6 * max(model_diagonal(), 1.0)
    patches = [snapped(p, tolerance) for p in patches]
    signatures = {t: signature(t) for t in before}
    tools = [(2, tool_surface(p)) for p in patches]
    gmsh.model.occ.fragment([(3, v) for v in volumes], tools)
    gmsh.model.occ.synchronize()
    restored = restore_tags(signatures, tolerance)
    after = {tag for _, tag in gmsh.model.getEntities(2)}
    hosts = sorted({p.host for p in patches})
    split = before - restored
    if not split <= set(hosts):
        raise HelperError(
            "MeshingFailed",
            "Imprinting a patch changed faces it does not lie on.",
            "Move the patch away from the face's edges, or make it smaller.",
            [face_id(t) for t in sorted(split - set(hosts))],
        )
    result = Imprinted([tag for _, tag in gmsh.model.getEntities(3)])
    new = sorted(after - before)
    loose = [s for s in new if len(gmsh.model.getAdjacencies(2, s)[0]) == 0]
    if loose:
        raise HelperError(
            "MeshingFailed",
            "A patch does not lie on its face: part of it was left outside the part.",
            "Move the patch's centre onto the face and keep its outline inside the face's edges.",
            [face_id(p.host) for p in patches],
        )
    for s in new:
        # Model calls only from here on: setTag renumbered the model, not OpenCASCADE's own tags.
        samples = boundary_samples(s)
        centre = samples.mean(axis=0)
        owner = piece_owner(patches, split, signatures, samples, 1e3 * tolerance)
        if owner is None:
            raise HelperError(
                "MeshingFailed",
                "Imprinting a patch made a face that lies on none of the patched faces.",
                "Make the patch smaller or move it away from the face's edges.",
                [face_id(h) for h in hosts],
            )
        result.pieces.setdefault(owner, []).append(s)
        for p in patches:
            if p.host == owner and all(p.inside(q, 1e3 * tolerance) for q in samples):
                result.regions.setdefault(p.key, []).append(s)
    for p in patches:
        if p.key not in result.regions:
            raise HelperError(
                "MeshingFailed",
                "A patch could not be imprinted on its face.",
                "Check that the patch lies inside the face, then mesh again.",
                [face_id(p.host)],
            )
    log(f"imprinted {len(patches)} patches on {len(hosts)} faces into {len(new)} faces")
    return result
