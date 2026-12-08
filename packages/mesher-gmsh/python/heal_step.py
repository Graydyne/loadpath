"""Heal a STEP file: close small gaps and remove slivers and tiny edges, then write the result.

Two OpenCASCADE steps: defeaturing (BRepAlgoAPI_Defeaturing) removes each sliver face narrower
than the tolerance, extending its neighbours over it; then ShapeFix (healShapes) closes gaps and
drops edges and faces that are invalid at the tolerance (it leaves a valid but tiny face alone).

Request:  {"stepPath": str, "outPath": str, "tolerance": float}
Response: {"path": str, "tolerance": float, "before": {kind: count}, "after": {kind: count},
           "volumeBefore": float, "volumeAfter": float}

Opt-in only (the `geometry.heal` command), never on import: OpenCASCADE's ShapeFix also rebuilds
faces that were fine, which renumbers them and can change the volume, and a part that meshed before
need not mesh after. So healing writes a new file the user can look at, and
it is refused when the result is not a watertight solid or its volume moves by more than
MAX_VOLUME_CHANGE (healing that closes a 0.01 mm gap must not add or remove material).
"""

from __future__ import annotations

import os
from typing import Any

import gmsh

from common import HelperError, load_step, log, model_diagonal, require, serve, watertight
from diagnostics import Limits, curve_faces, free_edges, gaps, slivers, tiny_edges

MAX_VOLUME_CHANGE = 0.01


def counts(limits: Limits) -> dict[str, int]:
    """Issues of each kind on the current model (all but self-intersections, which need a triangulation)."""
    surfaces = [tag for _, tag in gmsh.model.getEntities(2)]
    faces = curve_faces(surfaces)
    return {
        "free-edge": len(free_edges(surfaces, faces)),
        "gap": len(gaps(faces, limits.gap)),
        "sliver-face": len(slivers(surfaces, limits.sliver_width)),
        "tiny-edge": len(tiny_edges(faces, limits.tiny_edge)),
    }


def total_volume() -> float:
    return sum(float(gmsh.model.occ.getMass(3, v)) for _, v in gmsh.model.getEntities(3))


def remove_slivers(tolerance: float) -> None:
    """Defeature the faces narrower than `tolerance`; keep the shape as it is if that fails."""
    surfaces = [tag for _, tag in gmsh.model.getEntities(2)]
    narrow = [int(issue["face"][1:]) for issue in slivers(surfaces, tolerance)]
    if not narrow:
        return
    volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    try:
        gmsh.model.occ.defeature(volumes, narrow)
    except Exception as error:  # noqa: BLE001 - the counts after say the slivers are still there
        log(f"defeaturing {len(narrow)} sliver faces failed ({error}); kept them")
    gmsh.model.occ.synchronize()


def build(request: dict[str, Any]) -> dict[str, Any]:
    step_path = require(request, "stepPath", str)
    out_path = require(request, "outPath", str)
    tolerance = float(require(request, "tolerance", (int, float)))
    if tolerance <= 0:
        raise HelperError("BadRequest", "tolerance must be positive.", "Pass a healing tolerance in mm, such as 0.01.")

    load_step(step_path, request.get("units"))
    limits = Limits.for_diagonal(model_diagonal())
    before = counts(limits)
    volume_before = total_volume()

    remove_slivers(tolerance)
    gmsh.model.occ.healShapes(gmsh.model.getEntities(3), tolerance, True, True, True, True, True)
    gmsh.model.occ.synchronize()
    volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    if not volumes or not all(watertight(v) for v in volumes):
        raise HelperError(
            "HealFailed",
            f"Healing within {tolerance:g} mm did not leave a watertight solid.",
            "Keep the part as imported, or repair it in CAD; a smaller tolerance changes less.",
        )
    volume_after = total_volume()
    change = abs(volume_after - volume_before) / volume_before
    if change > MAX_VOLUME_CHANGE:
        raise HelperError(
            "HealFailed",
            f"Healing within {tolerance:g} mm changed the volume by {100 * change:.1f} % "
            f"({volume_before:.6g} to {volume_after:.6g} mm3), so it changed the part, not just its defects.",
            "Use a smaller tolerance, or repair the part in CAD.",
        )
    after = counts(limits)
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    gmsh.write(out_path)
    log(f"healed within {tolerance:g} mm: {before} -> {after}; volume {volume_before:.6g} -> {volume_after:.6g} mm3")
    return {
        "path": out_path,
        "tolerance": tolerance,
        "before": before,
        "after": after,
        "volumeBefore": volume_before,
        "volumeAfter": volume_after,
    }


if __name__ == "__main__":
    serve(build)
