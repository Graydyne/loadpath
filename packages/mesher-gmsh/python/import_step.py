"""Import a STEP file: geometry index (faces, edges, bodies) plus a display tessellation.

Request:  {"stepPath": str, "workDir": str, "units"?: "mm" | "cm" | "m" | "in" | "ft"}
Response: {"index": GeometryIndexRaw, "tessellation": {"path": str, "faces": [...]}}

The tessellation binary holds, per face and in this order: positions (float32 xyz), normals
(float32 xyz, outward), indices (uint32, counter-clockwise seen from outside). Offsets in the
JSON are byte offsets into the file.
"""

from __future__ import annotations

import math
import os
import re
import time
from typing import Any

import gmsh
import numpy as np

from common import HelperError, body_id, edge_id, face_id, load_step, log, model_diagonal, parse_tag, require, serve, watertight
from diagnostics import import_report, joined_bodies
from interfaces import BUDGET_S, find_interfaces

KIND_BY_GMSH_TYPE = {
    "Plane": "plane",
    "Cylinder": "cylinder",
    "Cone": "cone",
    "Sphere": "sphere",
    "Torus": "torus",
    "BSpline surface": "bspline",
    "Bezier surface": "bspline",
}

SHARP_CONCAVE_MIN_DEG = 10.0
# Display triangulation: chords within 0.1 % of the part's diagonal of the surface, and at most
# ~14 degrees of turn per triangle (25 segments round a hole, as the old 2D mesh had).
STL_LINEAR_DEFLECTION = 0.001
STL_ANGULAR_DEFLECTION = 0.25
# Barycentric coordinates of the points each triangle contributes to geometry sampling: its centroid
# and one point towards each corner, so a face drawn with a single triangle still gives four.
SAMPLE_BARYCENTRIC = np.array([[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4]], dtype=float) / np.array([[3], [6], [6], [6]])
# The display triangulation encloses a solid's volume to within about 1 % (chords cut curved faces).
VOLUME_CHECK_TOLERANCE = 0.05
# A face whose triangles' area is this far off its true area is not trusted in the volume check.
TRIANGULATION_AREA_TOLERANCE = 0.02
# Probing every face of a solid (tens of ms each) stops after this long; the rest keep OCC's normal.
PROBE_BUDGET_S = 60.0
TRIANGLE = 2  # Gmsh element type: 3-node triangle
FAN_POINTS_PER_CURVE = 8
# Edges whose faces turn by more than ~177 degrees (a knife edge or a slit) are classified by probing.
MIN_SIN_TURN = 0.05


def unit(v: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else v


def canonical_direction(v: np.ndarray) -> np.ndarray:
    """Flip a direction so its largest component is positive (axes have no inherent sign)."""
    v = unit(v)
    return -v if v[int(np.argmax(np.abs(v)))] < 0 else v


def rounded(values: Any, digits: int) -> list[float]:
    return [round(float(x), digits) + 0.0 for x in values]


class FaceSampler:
    """Display triangulation of one face plus helpers to evaluate outward normals on it.

    Starts from Gmsh's surface normal, which OpenCASCADE orients out of the solid the face bounds
    (see `orient_faces`); `flip` turns it round where that does not hold.
    """

    def __init__(self, tag: int, volume: int) -> None:
        self.tag = tag
        self.volume = volume
        self.sign = 1.0
        _, elem_nodes = gmsh.model.mesh.getElementsByType(TRIANGLE, tag)
        if len(elem_nodes) > 0:
            node_tags, coords, _ = gmsh.model.mesh.getNodesByElementType(TRIANGLE, tag, returnParametricCoord=False)
            unique_tags, first = np.unique(np.asarray(node_tags), return_index=True)
            self.points = np.asarray(coords, dtype=float).reshape(-1, 3)[first]
            self.triangles = np.searchsorted(unique_tags, np.asarray(elem_nodes)).astype(np.int64).reshape(-1, 3)
        else:
            log(f"warning: OpenCASCADE left face {face_id(tag)} untriangulated; drawing it as a fan over its boundary")
            self.points, self.triangles = boundary_fan(tag)
        self.fanned = len(elem_nodes) == 0
        self.params = invert(tag, self.points)
        self.normals = unit_rows(self.raw_normals(self.params))
        # Wind the triangles counter-clockwise seen along the normal: the triangulation of a face is
        # consistently wound, so compare its area-weighted normal with the surface normals.
        if float(np.sum(self.area_vectors() * self.normals[self.triangles].sum(axis=1))) < 0:
            self.triangles = self.triangles[:, [0, 2, 1]]
        self.centroids = self.points[self.triangles].mean(axis=1)
        self.rim = rim(self.points, self.triangles)
        # Whether the triangles cover the face: a fan over an untriangulated face, or a triangulation
        # whose area is off OpenCASCADE's, says nothing reliable about the volume the face encloses.
        drawn = float(np.linalg.norm(self.area_vectors(), axis=1).sum() / 2)
        exact = float(gmsh.model.occ.getMass(2, tag))
        self.reliable = not self.fanned and abs(drawn - exact) <= TRIANGULATION_AREA_TOLERANCE * exact

    def flip(self) -> None:
        self.sign = -self.sign
        self.normals = -self.normals
        self.triangles = self.triangles[:, [0, 2, 1]]

    def area_vectors(self) -> np.ndarray:
        """Per triangle: twice its area times its unit normal, following the winding."""
        p = self.points[self.triangles]
        return np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])

    def divergence_volume(self) -> float:
        """This face's term of the divergence theorem (sum of x . n dA / 3) over its triangles."""
        return float(np.sum(self.centroids * self.area_vectors()) / 6.0)

    def raw_normals(self, uv: np.ndarray) -> np.ndarray:
        return np.asarray(gmsh.model.getNormal(self.tag, uv.reshape(-1).tolist()), dtype=float).reshape(-1, 3)

    def outward_normals(self, uv: np.ndarray) -> np.ndarray:
        return self.sign * self.raw_normals(uv)

    def outward_normal_at(self, point: np.ndarray) -> np.ndarray:
        _, uv = gmsh.model.getClosestPoint(2, self.tag, point.tolist())
        return unit(self.outward_normals(np.asarray(uv))[0])

    def sample_points(self, count: int = 24) -> tuple[np.ndarray, np.ndarray]:
        """Points on the trimmed face (points inside its triangles projected onto the surface), uv."""
        pool = np.einsum("kj,tjx->tkx", SAMPLE_BARYCENTRIC, self.points[self.triangles]).reshape(-1, 3)
        if len(pool) > count:
            pool = pool[np.linspace(0, len(pool) - 1, count).astype(int)]
        closest, uv = gmsh.model.getClosestPoint(2, self.tag, pool.reshape(-1).tolist())
        return np.asarray(closest, dtype=float).reshape(-1, 3), np.asarray(uv, dtype=float).reshape(-1, 2)

    def into_face(self, point: np.ndarray, tangent: np.ndarray, normal: np.ndarray) -> np.ndarray | None:
        """Unit direction from `point` on this face's boundary into the face, in its tangent plane.

        From the boundary segment of the face's triangulation nearest `point`, towards the opposite
        corner of its triangle: that corner lies inside the trimmed face. None when the result is
        not clearly across the boundary.
        """
        a, b, apex = self.rim
        ab = b - a
        s = np.clip(np.einsum("ij,ij->i", point - a, ab) / np.maximum(np.einsum("ij,ij->i", ab, ab), 1e-300), 0, 1)
        foot = a + s[:, None] * ab
        k = int(np.argmin(np.linalg.norm(foot - point, axis=1)))
        v = apex[k] - foot[k]
        d = v - np.dot(v, tangent) * tangent
        d = d - np.dot(d, normal) * normal
        length = float(np.linalg.norm(d))
        return d / length if length > 1e-3 * float(np.linalg.norm(v)) else None

    def normal_points_inward(self, eps: float) -> bool:
        """Ask OpenCASCADE which side of the face the material is on.

        Exact but slow: each point classification costs tens of milliseconds on real CAD, so it is
        only used where the model does not settle the orientation (see `orient_faces`).
        """
        points, uv = self.sample_points(8)
        for p, n in zip(points, unit_rows(self.outward_normals(uv))):
            if gmsh.model.isInside(3, self.volume, np.concatenate([p + eps * n, p - eps * n]).tolist()) == 1:
                return gmsh.model.isInside(3, self.volume, (p + eps * n).tolist()) == 1
        log(f"warning: could not orient face {face_id(self.tag)}; assuming its surface normal is outward")
        return False


def rim(points: np.ndarray, triangles: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Boundary segments of a triangulated face (edges of one triangle only), as start and end
    points, with the opposite corner of the triangle each belongs to."""
    edges = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])
    apex = np.concatenate([triangles[:, 2], triangles[:, 0], triangles[:, 1]])
    _, first, counts = np.unique(np.sort(edges, axis=1), axis=0, return_index=True, return_counts=True)
    once = first[counts == 1]
    return points[edges[once, 0]], points[edges[once, 1]], points[apex[once]]


def invert(tag: int, points: np.ndarray) -> np.ndarray:
    """(u, v) of points on a surface (point inversion)."""
    return np.asarray(gmsh.model.getParametrization(2, tag, points.reshape(-1).tolist()), dtype=float).reshape(-1, 2)


def boundary_fan(tag: int) -> tuple[np.ndarray, np.ndarray]:
    """Triangles from a point on the face to points along its boundary curves.

    For the rare face OpenCASCADE does not triangulate (in practice zero-area slivers); right for
    a convex face, rough for others, and only drawn.
    """
    ring: list[np.ndarray] = []
    for _, c in gmsh.model.getBoundary([(2, tag)], oriented=True):
        t0, t1 = gmsh.model.getParametrizationBounds(1, abs(c))
        start, end = (t1[0], t0[0]) if c < 0 else (t0[0], t1[0])
        ts = np.linspace(start, end, FAN_POINTS_PER_CURVE, endpoint=False)
        ring.append(np.asarray(gmsh.model.getValue(1, abs(c), ts.tolist()), dtype=float).reshape(-1, 3))
    boundary = np.concatenate(ring)
    centre, _ = gmsh.model.getClosestPoint(2, tag, boundary.mean(axis=0).tolist())
    points = np.vstack([np.asarray(centre, dtype=float).reshape(1, 3), boundary])
    k = np.arange(1, len(points))
    return points, np.stack([np.zeros_like(k), k, np.roll(k, -1)], axis=1)


def orient_faces(samplers: dict[int, FaceSampler], face_volumes: dict[int, list[int]], eps: float) -> dict[int, bool]:
    """Make every sampler's normal point out of the volume it is reported against.

    OpenCASCADE orients each face in a solid's shell and Gmsh's surface normal follows it, so the
    normal of a face that bounds one solid already points out. A face shared by two volumes (an
    assembly after fragmenting) points out of only one of them, so it is probed. Then each volume
    is checked with the divergence theorem: its faces, outward, must enclose its volume.

    A face whose triangulation is unreliable (OpenCASCADE left it untriangulated, as the NASA CRM
    wing's pylon face, or its triangles' area is off its own) throws that check off by itself; the
    check passes when such faces can account for the difference, and nothing is probed, since
    their orientation came from the shell like every other face's. Otherwise (an inverted or badly
    sewn solid) every face is probed, within PROBE_BUDGET_S: on the CRM wing that was 1,707 probes
    and 464 s. Returns, per volume, whether its faces enclose its volume.
    """
    for s, face in samplers.items():
        if len(face_volumes[s]) > 1 and face.normal_points_inward(eps):
            face.flip()
    enclosed_ok: dict[int, bool] = {}
    for v in sorted({vs[0] for vs in face_volumes.values()}):
        bounding = [s for s in samplers if v in face_volumes[s]]
        expected = float(gmsh.model.occ.getMass(3, v))

        def term(s: int) -> float:
            return (1 if samplers[s].volume == v else -1) * samplers[s].divergence_volume()

        enclosed = sum(term(s) for s in bounding)
        if abs(enclosed - expected) <= VOLUME_CHECK_TOLERANCE * expected:
            enclosed_ok[v] = True
            continue
        unreliable = [s for s in bounding if not samplers[s].reliable]
        if unreliable:
            reliable = sum(term(s) for s in bounding if samplers[s].reliable)
            slack = sum(abs(term(s)) for s in unreliable) + VOLUME_CHECK_TOLERANCE * expected
            if abs(reliable - expected) <= slack:
                log(
                    f"warning: {body_id(v)}'s volume check is approximate: {len(unreliable)} faces "
                    f"({', '.join(face_id(s) for s in unreliable[:8])} ...) are not triangulated closely"
                )
                enclosed_ok[v] = True
                continue
        log(f"warning: the faces of {body_id(v)} enclose {enclosed:.6g} mm3, not {expected:.6g}; probing each face")
        started = time.monotonic()
        for s in bounding:
            if time.monotonic() - started > PROBE_BUDGET_S:
                log(f"warning: stopped probing {body_id(v)}'s faces after {PROBE_BUDGET_S:.0f} s")
                break
            face = samplers[s]
            if face.volume == v and face.normal_points_inward(eps):
                face.flip()
        enclosed = sum(term(s) for s in bounding)
        enclosed_ok[v] = abs(enclosed - expected) <= VOLUME_CHECK_TOLERANCE * expected
    return enclosed_ok


def unit_rows(a: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(a, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return a / norms


def axis_origin(points: np.ndarray, normals: np.ndarray, direction: np.ndarray, anchor: np.ndarray) -> np.ndarray:
    """Point on the axis of a surface of revolution: its normal lines all cross the axis.

    Project points and normals onto the plane perpendicular to the axis, intersect the projected
    normal lines in least squares, then slide along the axis to the point nearest `anchor`.
    """
    proj = np.eye(3) - np.outer(direction, direction)
    a = np.zeros((3, 3))
    b = np.zeros(3)
    for p, n in zip(points @ proj, unit_rows(normals @ proj)):
        m = proj - np.outer(n, n)
        a += m
        b += m @ p
    a += np.outer(direction, direction)  # pin the free axial coordinate to 0
    origin = np.linalg.solve(a, b)
    return origin + direction * float(np.dot(anchor - origin, direction))


def describe_revolution(face: FaceSampler, kind: str, centroid: np.ndarray) -> dict[str, Any]:
    points, uv = face.sample_points(32)
    normals = face.outward_normals(uv)
    if kind == "cylinder":
        _, _, dir_max, dir_min = gmsh.model.getPrincipalCurvatures(face.tag, uv[:4].reshape(-1).tolist())
        k_max, k_min, _, _ = gmsh.model.getPrincipalCurvatures(face.tag, uv[:1].reshape(-1).tolist())
        # The zero-curvature principal direction of a cylinder is its axis.
        directions = np.asarray(dir_min if abs(k_min[0]) < abs(k_max[0]) else dir_max, dtype=float).reshape(-1, 3)
        direction = canonical_direction(directions[0])
    elif kind == "cone":
        # Unit normals of a cone make a constant angle with the axis: centred normals are perpendicular to it.
        centred = unit_rows(normals) - unit_rows(normals).mean(axis=0)
        direction = canonical_direction(np.linalg.svd(centred)[2][-1])
    else:
        raise ValueError(kind)
    origin = axis_origin(points, normals, direction, centroid)
    radial = points - origin - np.outer((points - origin) @ direction, direction)
    radius = float(np.linalg.norm(radial, axis=1).mean())
    concave = bool(np.mean(np.sum(unit_rows(normals) * radial, axis=1)) < 0)
    info: dict[str, Any] = {
        "axis": {"origin": rounded(origin, 6), "direction": rounded(direction, 9)},
        "concave": concave,
    }
    if kind == "cylinder":
        info["radius"] = round(radius, 6)
    return info


# A face fits a cylinder when its normals are this close to one plane (smallest over largest
# singular value) and its points this close to one radius (spread over mean). A B-spline that
# approximates a circle (a loft's) is off by about 1e-5 of the radius.
CYLINDER_FIT_NORMALS = 1e-3
CYLINDER_FIT_RADIUS = 1e-4


def fit_cylinder(face: FaceSampler, centroid: np.ndarray, diagonal: float) -> dict[str, Any] | None:
    """The cylinder a face of unnamed surface type lies on, as describe_revolution gives it, or None.

    A cylinder's normals are all perpendicular to its axis, so the axis is the normals' direction
    of least spread; every point is then one radius from it. A nearly flat face fits a cylinder
    larger than the part (14 m on SimJEB bracket 379); that is not one.
    """
    points, uv = face.sample_points(32)
    if len(points) < 6:
        return None
    normals = unit_rows(face.outward_normals(uv))
    singular = np.linalg.svd(normals, compute_uv=False)
    # Normals in one plane (a cylinder's), but not all along one line (a flat face's).
    if singular[-1] > CYLINDER_FIT_NORMALS * singular[0] or singular[1] <= CYLINDER_FIT_NORMALS * singular[0]:
        return None
    direction = canonical_direction(np.linalg.svd(normals)[2][-1])
    origin = axis_origin(points, normals, direction, centroid)
    radial = points - origin - np.outer((points - origin) @ direction, direction)
    radii = np.linalg.norm(radial, axis=1)
    radius = float(radii.mean())
    if not 0 < radius <= diagonal or float(radii.max() - radii.min()) > CYLINDER_FIT_RADIUS * radius:
        return None
    concave = bool(np.mean(np.sum(normals * radial, axis=1)) < 0)
    return {
        "axis": {"origin": rounded(origin, 6), "direction": rounded(direction, 9)},
        "concave": concave,
        "radius": round(radius, 6),
    }


def describe_sphere(face: FaceSampler) -> dict[str, Any]:
    points, uv = face.sample_points(16)
    normals = unit_rows(face.outward_normals(uv))
    a = np.zeros((3, 3))
    b = np.zeros(3)
    for p, n in zip(points, normals):
        m = np.eye(3) - np.outer(n, n)
        a += m
        b += m @ p
    center = np.linalg.solve(a, b)
    radius = float(np.linalg.norm(points - center, axis=1).mean())
    return {"radius": round(radius, 6), "concave": bool(np.mean(np.sum(normals * (points - center), axis=1)) < 0)}


def triangulate(diag: float) -> None:
    """Display triangulation straight from OpenCASCADE (BRepMesh, chordal and angular deflection).

    Not Gmsh's 2D mesher: the display needs no element quality, and Gmsh's curvature-based sizing
    can run for many minutes on real CAD (on a 56 mm arc of 47 m radius in SimJEB bracket 339).
    """
    gmsh.option.setNumber("Mesh.StlLinearDeflectionRelative", 0)
    gmsh.option.setNumber("Mesh.StlLinearDeflection", STL_LINEAR_DEFLECTION * diag)
    gmsh.option.setNumber("Mesh.StlAngularDeflection", STL_ANGULAR_DEFLECTION)
    gmsh.model.mesh.importStl()


def build(request: dict[str, Any]) -> dict[str, Any]:
    step_path = require(request, "stepPath", str)
    work_dir = require(request, "workDir", str)
    loaded = load_step(step_path, request.get("units"))
    volumes = loaded.volumes
    diag = model_diagonal()
    eps = 1e-4 * diag

    # Before triangulating: OpenCASCADE's bounding boxes use a shape's triangulation once it has one.
    bodies_out = with_handles([describe_body(v, loaded.labels.get(v, "")) for v in volumes])
    log("stage: triangulating the faces")
    triangulate(diag)
    # Testing only: faces to treat as OpenCASCADE leaving them untriangulated, as it does one
    # B-spline face of the NASA CRM wing.
    for name in request.get("untriangulated", []):
        gmsh.model.mesh.clear([(2, parse_tag(name))])

    face_volumes: dict[int, list[int]] = {}
    for v in volumes:
        for _, s in gmsh.model.getBoundary([(3, v)], oriented=False):
            face_volumes.setdefault(abs(s), []).append(v)
    samplers = {s: FaceSampler(s, vs[0]) for s, vs in face_volumes.items()}
    log("stage: orienting the faces")
    encloses = orient_faces(samplers, face_volumes, eps)
    log("stage: describing the faces and edges")

    curve_faces: dict[int, list[int]] = {}
    for s in samplers:
        _, curves = gmsh.model.getAdjacencies(2, s)
        for c in curves:
            faces = curve_faces.setdefault(int(c), [])
            if s not in faces:
                faces.append(s)

    faces_out = []
    infos: dict[int, dict[str, Any]] = {}
    blob = bytearray()
    tess_faces = []
    for s, face in samplers.items():
        gtype = gmsh.model.getType(2, s)
        kind = KIND_BY_GMSH_TYPE.get(gtype, "other")
        area = float(gmsh.model.occ.getMass(2, s))
        centroid = np.asarray(gmsh.model.occ.getCenterOfMass(2, s), dtype=float)
        info: dict[str, Any] = {"id": face_id(s), "kind": kind, "area": round(area, 6), "centroid": rounded(centroid, 6)}
        if kind == "plane":
            info["normal"] = rounded(plane_normal(face), 9)
        elif kind in ("cylinder", "cone"):
            info.update(describe_revolution(face, kind, centroid))
        elif kind == "sphere":
            info.update(describe_sphere(face))
        elif kind in ("other", "bspline"):
            # A cylinder written as a B-spline (SimJEB bracket 379's bolt holes) or as a surface
            # type Gmsh does not name ("Unknown": NIST CTC-01's bolt bores). Fit it.
            cylinder = fit_cylinder(face, centroid, diag)
            if cylinder is not None:
                info.update({"kind": "cylinder", **cylinder})
        lo = face.points.min(axis=0)
        hi = face.points.max(axis=0)
        info["bbox"] = {"min": rounded(lo, 6), "max": rounded(hi, 6)}
        neighbours = sorted({f for c, fs in curve_faces.items() if s in fs for f in fs if f != s})
        info["adjacent"] = [face_id(f) for f in neighbours]
        # A name the STEP gives this face through an XDE label; Gmsh 4.15 reads none from
        # ADVANCED_FACE names (docs/exemplars/solidcraft.md, "Spike"), so this is usually absent.
        name = gmsh.model.getEntityName(2, s)
        if name:
            info["persistentName"] = name
        faces_out.append(info)
        infos[s] = info

        record = {"faceId": face_id(s)}
        for name, array in (
            ("positions", face.points.astype(np.float32)),
            ("normals", face.normals.astype(np.float32)),
            ("indices", face.triangles.astype(np.uint32)),
        ):
            record[f"{name}Offset"] = len(blob)
            record[f"{name}Length"] = int(array.size)
            blob.extend(array.tobytes())
        tess_faces.append(record)

    edges_out = []
    for c, faces in sorted(curve_faces.items()):
        length = float(gmsh.model.occ.getMass(1, c))
        dihedral, sharp = 180.0, False
        if len(faces) == 2:
            dihedral, sharp = dihedral_at_curve(c, samplers[faces[0]], samplers[faces[1]], eps)
        edges_out.append(
            {
                "id": edge_id(c),
                "faces": [face_id(f) for f in faces],
                "length": round(length, 6),
                "dihedralDeg": round(dihedral, 3),
                "sharpConcave": sharp,
            }
        )

    log("stage: finding where the bodies meet")
    interfaces, unchecked = find_interfaces(
        volumes,
        face_volumes,
        infos,
        samplers,
        [(o.a, o.b, o.volume) for o in loaded.overlaps],
        diag,
        float(request.get("interfaceBudgetS", BUDGET_S)),
    )

    log("stage: checking the geometry for defects")
    repairs = [] if loaded.closed is None else [loaded.closed.describe()]
    triangulations = {s: (face.points, face.triangles) for s, face in samplers.items()}
    closed = all(watertight(v) and encloses[v] for v in volumes)
    untriangulated = sorted(s for s, face in samplers.items() if face.fanned)
    joined = joined_bodies(face_volumes)
    report = import_report(sorted(samplers), diag, triangulations, repairs, closed, untriangulated, joined)

    os.makedirs(work_dir, exist_ok=True)
    tess_path = os.path.join(work_dir, "tessellation.bin")
    with open(tess_path, "wb") as fh:
        fh.write(blob)
    log(f"imported {len(faces_out)} faces, {len(edges_out)} edges, {len(bodies_out)} bodies")
    return {
        "index": {
            "bodies": bodies_out,
            "faces": faces_out,
            "edges": edges_out,
            "report": report,
            "declaredUnit": loaded.declared_unit,
            "interfaces": interfaces,
            **({"unchecked": unchecked} if unchecked else {}),
        },
        "tessellation": {"path": tess_path, "faces": tess_faces},
    }


def describe_body(v: int, label: str) -> dict[str, Any]:
    xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.occ.getBoundingBox(3, v)
    return {
        "id": body_id(v),
        "name": body_name(label),
        "volume": round(float(gmsh.model.occ.getMass(3, v)), 6),
        "bbox": {"min": rounded([xmin, ymin, zmin], 6), "max": rounded([xmax, ymax, zmax], 6)},
        "centroid": rounded(gmsh.model.occ.getCenterOfMass(3, v), 6),
        "faces": [face_id(abs(s)) for _, s in gmsh.model.getBoundary([(3, v)], oriented=False)],
    }


# OpenCASCADE names a solid the file gave no name after its own translator ("Open CASCADE STEP
# translator 8.0 1.2"); that is not a name a person gave.
TRANSLATOR_LABEL = re.compile(r"^(Open CASCADE STEP translator.*|Solid\s*\d*|Body\s*\d*|)$", re.I)


def body_name(path: str) -> str | None:
    """The STEP product name in a body's XDE label path (its last segment), or None."""
    label = path.split("/")[-1].strip()
    return None if TRANSLATOR_LABEL.match(label) else label


def with_handles(bodies: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each body with its handle, "body1" for the largest by volume: what selectors call it."""
    order = sorted(range(len(bodies)), key=lambda i: (-bodies[i]["volume"], i))
    handles = {i: f"body{rank + 1}" for rank, i in enumerate(order)}
    return [{**body, "handle": handles[i]} for i, body in enumerate(bodies)]


def plane_normal(face: FaceSampler) -> np.ndarray:
    _, uv = face.sample_points(1)
    return unit(face.outward_normals(uv)[0])


def dihedral_at_curve(curve: int, f1: FaceSampler, f2: FaceSampler, eps: float) -> tuple[float, bool]:
    """Angle through the material at the edge midpoint (90 = convex box edge, 270 = inside corner)."""
    t0, t1 = gmsh.model.getParametrizationBounds(1, curve)
    m = np.asarray(gmsh.model.getValue(1, curve, [0.5 * (t0[0] + t1[0])]), dtype=float)
    n1 = f1.outward_normal_at(m)
    n2 = f2.outward_normal_at(m)
    turn = math.degrees(math.acos(max(-1.0, min(1.0, float(np.dot(n1, n2))))))
    if turn < 1.0:
        return 180.0, False
    tangent = unit(np.asarray(gmsh.model.getDerivative(1, curve, [0.5 * (t0[0] + t1[0])]), dtype=float))
    concave = concave_from_faces(m, tangent, f1, n1, f2, n2)
    if concave is None:
        # Material lies on the side of each face opposite its outward normal. Stepping along
        # n1 - n2 leaves the material at a convex edge and enters it at a concave one.
        concave = gmsh.model.isInside(3, f1.volume, (m + eps * unit(n1 - n2)).tolist()) == 1
    if concave:
        return 180.0 + turn, turn >= SHARP_CONCAVE_MIN_DEG
    return 180.0 - turn, False


def concave_from_faces(
    m: np.ndarray, tangent: np.ndarray, f1: FaceSampler, n1: np.ndarray, f2: FaceSampler, n2: np.ndarray
) -> bool | None:
    """Whether the edge at `m` is re-entrant: each face rises above the other's tangent plane.

    With d2 the direction from the edge into the second face, n1 . d2 = -sin(turn) at a convex
    edge (the second face drops away below the first) and +sin(turn) at an inside corner. None
    (ask OpenCASCADE instead) when the faces fold back on each other, so sin(turn) carries no sign,
    or when the two faces do not both give a clear answer.
    """
    sin_turn = float(np.linalg.norm(np.cross(n1, n2)))
    if sin_turn < MIN_SIN_TURN and float(np.dot(n1, n2)) < 0:
        return None
    d1 = f1.into_face(m, tangent, n1)
    d2 = f2.into_face(m, tangent, n2)
    if d1 is None or d2 is None:
        return None
    rises1, rises2 = float(np.dot(n1, d2)), float(np.dot(n2, d1))
    if min(abs(rises1), abs(rises2)) < sin_turn / 2 or rises1 * rises2 < 0:
        return None
    return rises1 > 0

if __name__ == "__main__":
    serve(build)
