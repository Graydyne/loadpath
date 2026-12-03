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
from typing import Any

import gmsh
import numpy as np

from common import HelperError, face_id, load_step, log, require, serve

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
WORST_COUNT = 20
ELEMENTS_PER_CIRCLE = 12
POOR_SICN = 0.2


def parse_tag(face: str) -> int:
    if not (isinstance(face, str) and face.startswith("f") and face[1:].isdigit()):
        raise HelperError("BadRequest", f"'{face}' is not a face id.", "Face ids look like 'f12'.")
    return int(face[1:])


def apply_sizing(global_size: float, refinements: list[dict[str, Any]], surfaces: set[int]) -> None:
    gmsh.option.setNumber("Mesh.MeshSizeMax", global_size)
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    # At least 12 elements around a full circle, so holes and fillets are resolved at any global size.
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", ELEMENTS_PER_CIRCLE)
    thresholds = []
    for refinement in refinements:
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
        gmsh.model.mesh.field.setNumber(threshold, "DistMax", size + 3.0 * max(global_size - size, 0.0))
        thresholds.append(threshold)
    if thresholds:
        background = gmsh.model.mesh.field.add("Min")
        gmsh.model.mesh.field.setNumbers(background, "FieldsList", thresholds)
        gmsh.model.mesh.field.setAsBackgroundMesh(background)
        gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)


def generate() -> None:
    # One thread: the same input always gives the same mesh, which the singularity check
    # (re-solve with local refinement) relies on. Delaunay, not HXT: HXT is about 2x faster
    # overall but leaves elements 10-15% larger than the refinement field asks for, so "halving"
    # the mesh at a hot spot no longer halves it and singular corners look converged.
    gmsh.option.setNumber("General.NumThreads", 1)
    gmsh.option.setNumber("Mesh.Algorithm", 6)
    gmsh.option.setNumber("Mesh.Algorithm3D", 1)
    gmsh.option.setNumber("Mesh.Optimize", 1)
    gmsh.option.setNumber("Mesh.OptimizeNetgen", 1)
    gmsh.option.setNumber("Mesh.ElementOrder", 2)
    gmsh.option.setNumber("Mesh.SecondOrderLinear", 0)
    # Untangle only the curved boundary elements that need it (elastic smoothing of every element
    # costs 3-4x the meshing time for little gain).
    gmsh.option.setNumber("Mesh.HighOrderOptimize", 1)
    try:
        gmsh.model.mesh.generate(3)
    except Exception as error:  # noqa: BLE001
        raise HelperError(
            "MeshingFailed",
            f"Gmsh could not mesh the part: {error}",
            "Try a smaller mesh size, remove tiny features (sliver faces, short edges) or repair the CAD.",
        ) from error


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

    volumes = load_step(step_path)
    surfaces = {tag for _, tag in gmsh.model.getEntities(2)}
    apply_sizing(global_size, refinements, surfaces)
    generate()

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
