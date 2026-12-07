"""Shared plumbing for the Loadpath Gmsh helpers.

Protocol: one JSON request on stdin, one JSON response on stdout, logs on stderr.
The response is {"ok": true, "value": ...} or {"ok": false, "error": {"code", "message", "fix"}}.
Gmsh and OpenCASCADE print to file descriptor 1 from C++, so fd 1 is pointed at stderr while the
helper runs and the response is written to a saved copy of the original stdout.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from dataclasses import dataclass
from typing import Any, Callable

import gmsh
import numpy as np


class HelperError(Exception):
    """A typed failure. `faces` names the surfaces it happened on (face ids), when known."""

    def __init__(self, code: str, message: str, fix: str, faces: list[str] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.fix = fix
        self.faces = faces or []


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def error_response(error: HelperError) -> dict[str, Any]:
    response: dict[str, Any] = {"ok": False, "error": {"code": error.code, "message": error.message, "fix": error.fix}}
    if error.faces:
        response["error"]["faces"] = error.faces
    return response


# The saved stdout the response goes to, while `serve` runs.
_response_fd: int | None = None


def abort(error: HelperError) -> None:
    """Answer with `error` and exit now, from inside Gmsh (a size callback), where raising is lost.

    Gmsh calls Python callbacks through ctypes, which prints an exception and carries on meshing;
    so a guard that must stop Gmsh writes the response itself and ends the process.
    """
    if _response_fd is not None:
        os.write(_response_fd, json.dumps(error_response(error)).encode("utf-8"))
    log(f"stopped: {error.message}")
    os._exit(3)


def serve(handler: Callable[[dict[str, Any]], Any]) -> None:
    global _response_fd
    response_fd = os.dup(1)
    _response_fd = response_fd
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    try:
        # The protocol is UTF-8 whatever the locale (Windows decodes stdin as cp1252).
        request = json.loads(sys.stdin.buffer.read())
        response: dict[str, Any] = {"ok": True, "value": handler(request)}
    except HelperError as error:
        response = error_response(error)
    except Exception as error:  # noqa: BLE001 - every failure must become a typed response
        traceback.print_exc(file=sys.stderr)
        response = {
            "ok": False,
            "error": {
                "code": "HelperCrashed",
                "message": f"The Gmsh helper failed unexpectedly: {error}",
                "fix": "Check the helper log (stderr) and report the input file if the error repeats.",
            },
        }
    finally:
        if gmsh.isInitialized():
            gmsh.finalize()
    with os.fdopen(response_fd, "w", encoding="utf-8") as out:
        json.dump(response, out)


def versions() -> dict[str, str]:
    """Gmsh's release and the OpenCASCADE release it was built with, for the toolchain stamp."""
    build = gmsh.option.getString("General.BuildInfo")
    occ = next((part.split(":", 1)[1].strip() for part in build.split(";") if part.strip().startswith("OCC version:")), "")
    return {"gmsh": gmsh.__version__, "occ": occ}


def require(request: dict[str, Any], key: str, kind: type) -> Any:
    value = request.get(key)
    if not isinstance(value, kind):
        raise HelperError(
            "BadRequest",
            f"Request field '{key}' is missing or not a {kind.__name__}.",
            "This is a bug in the TypeScript wrapper; the request must match the helper protocol.",
        )
    return value


# A STEP of surfaces with no solid (SimJEB bracket 124: one open shell with six micron-long free
# edges) is sewn into one: OpenCASCADE's shape healing (ShapeFix, BRepBuilderAPI_Sewing) at each
# tolerance in turn, as a fraction of the part's diagonal, until the result is a watertight solid.
# The largest, 1e-4 of the diagonal, is 25 um on a 250 mm bracket: sewing closes gaps, not holes.
SEW_TOLERANCES = (1e-6, 1e-5, 1e-4)


@dataclass(frozen=True)
class ClosedShell:
    """The file had surfaces but no solid; they were sewn into one."""

    faces: int
    free_edges: int
    tolerance: float
    volume: float

    def describe(self) -> dict[str, Any]:
        return {
            "kind": "closed-shell",
            "faces": self.faces,
            "freeEdges": self.free_edges,
            "tolerance": self.tolerance,
            "volume": self.volume,
        }


@dataclass(frozen=True)
class LoadedStep:
    """The volumes of a loaded STEP file, and the shell closure that made them, if one did."""

    volumes: list[int]
    closed: ClosedShell | None


def is_degenerate(curve: int) -> bool:
    """A zero-length edge OpenCASCADE puts at a pole (a sphere's, a cone's tip): normal, not a defect."""
    return not gmsh.model.getBoundary([(1, curve)], oriented=False) or gmsh.model.occ.getMass(1, curve) <= 0


def edge_uses(surfaces: list[int]) -> dict[int, int]:
    """How many times the boundaries of `surfaces` use each curve (a closed shell uses each twice).

    Degenerate edges are left out: a pole is used by one face only, in a closed shell too.
    """
    uses: dict[int, int] = {}
    for s in surfaces:
        for _, c in gmsh.model.getBoundary([(2, s)], combined=False, oriented=False):
            uses[abs(c)] = uses.get(abs(c), 0) + 1
    return {c: n for c, n in uses.items() if not is_degenerate(c)}


def watertight(volume: int) -> bool:
    """Every edge of the volume's faces bounds exactly two of them, and it encloses material."""
    faces = [abs(s) for _, s in gmsh.model.getBoundary([(3, volume)], oriented=False)]
    return all(n == 2 for n in edge_uses(faces).values()) and gmsh.model.occ.getMass(3, volume) > 0


def import_shapes(path: str) -> None:
    gmsh.model.add("part")
    try:
        gmsh.model.occ.importShapes(path)
    except Exception as error:  # noqa: BLE001
        raise HelperError(
            "GeometryImportFailed",
            f"OpenCASCADE could not read {os.path.basename(path)}: {error}",
            "Re-export the part from CAD as STEP AP214 or AP242 with solids, not surfaces.",
        ) from error
    gmsh.model.occ.synchronize()


def close_shells(path: str) -> ClosedShell:
    """Sew a model of surfaces into a watertight solid, or raise NoSolid saying why not."""
    name = os.path.basename(path)
    surfaces = [tag for _, tag in gmsh.model.getEntities(2)]
    if not surfaces:
        raise HelperError(
            "NoSolid",
            f"{name} contains no solid body and no surfaces (only curves or points).",
            "Export the part as a closed solid; wireframes cannot be meshed.",
        )
    log("stage: sewing the surfaces into a solid")
    free_edges = sum(1 for n in edge_uses(surfaces).values() if n == 1)
    diagonal = model_diagonal()
    for fraction in SEW_TOLERANCES:
        tolerance = fraction * diagonal
        try:
            gmsh.model.occ.healShapes([], tolerance, True, True, True, True, True)
            gmsh.model.occ.synchronize()
        except Exception as error:  # noqa: BLE001 - try a wider tolerance on a fresh copy
            log(f"sewing within {tolerance:.3g} mm failed: {error}")
        volumes = [tag for _, tag in gmsh.model.getEntities(3)]
        if volumes and all(watertight(v) for v in volumes):
            volume = sum(gmsh.model.occ.getMass(3, v) for v in volumes)
            log(f"sewed {len(surfaces)} surfaces into {len(volumes)} solid(s) within {tolerance:.3g} mm: {volume:.6g} mm3")
            return ClosedShell(len(surfaces), free_edges, tolerance, volume)
        gmsh.model.remove()
        import_shapes(path)
    raise HelperError(
        "NoSolid",
        f"{name} has {len(surfaces)} surfaces but no solid, and they do not close: {free_edges} free edges "
        f"remain open after sewing within {SEW_TOLERANCES[-1] * diagonal:.3g} mm.",
        "The surfaces leave a hole. Close it in CAD (knit or stitch the surfaces into a solid) and export a solid.",
    )


def load_step(path: str) -> LoadedStep:
    """Load a STEP file into a fresh model and return its volumes.

    Import and meshing both call this, so entity tags (and therefore FaceIds) agree between them:
    the shell closure is deterministic for the same file.
    """
    if not os.path.isfile(path):
        raise HelperError("FileNotFound", f"No file at {path}.", "Check the path; it must point to a .step or .stp file.")
    gmsh.initialize(readConfigFiles=False)
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.option.setNumber("General.Verbosity", 2)
    gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
    log("stage: reading the STEP file")
    import_shapes(path)
    closed = None
    if not gmsh.model.getEntities(3):
        closed = close_shells(path)
    volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    if len(volumes) > 1:
        gmsh.model.occ.fragment([(3, v) for v in volumes[:1]], [(3, v) for v in volumes[1:]])
        gmsh.model.occ.synchronize()
        volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    return LoadedStep(volumes, closed)


def model_diagonal() -> float:
    xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.getBoundingBox(-1, -1)
    return float(np.linalg.norm([xmax - xmin, ymax - ymin, zmax - zmin]))


def face_id(tag: int) -> str:
    return f"f{tag}"


def parse_tag(face: str) -> int:
    """The Gmsh surface tag of a face id ("f12" -> 12)."""
    if not (isinstance(face, str) and face.startswith("f") and face[1:].isdigit()):
        raise HelperError("BadRequest", f"'{face}' is not a face id.", "Face ids look like 'f12'.")
    return int(face[1:])


def edge_id(tag: int) -> str:
    return f"e{tag}"


def body_id(tag: int) -> str:
    return f"b{tag}"
