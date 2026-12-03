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
from typing import Any, Callable

import gmsh
import numpy as np


class HelperError(Exception):
    def __init__(self, code: str, message: str, fix: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.fix = fix


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def serve(handler: Callable[[dict[str, Any]], Any]) -> None:
    response_fd = os.dup(1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    try:
        request = json.load(sys.stdin)
        response: dict[str, Any] = {"ok": True, "value": handler(request)}
    except HelperError as error:
        response = {"ok": False, "error": {"code": error.code, "message": error.message, "fix": error.fix}}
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
    with os.fdopen(response_fd, "w") as out:
        json.dump(response, out)


def require(request: dict[str, Any], key: str, kind: type) -> Any:
    value = request.get(key)
    if not isinstance(value, kind):
        raise HelperError(
            "BadRequest",
            f"Request field '{key}' is missing or not a {kind.__name__}.",
            "This is a bug in the TypeScript wrapper; the request must match the helper protocol.",
        )
    return value


def load_step(path: str) -> list[int]:
    """Load a STEP file into a fresh model and return the volume tags.

    Import and meshing both call this, so entity tags (and therefore FaceIds) agree between them.
    """
    if not os.path.isfile(path):
        raise HelperError("FileNotFound", f"No file at {path}.", "Check the path; it must point to a .step or .stp file.")
    gmsh.initialize(readConfigFiles=False)
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.option.setNumber("General.Verbosity", 2)
    gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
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
    volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    if not volumes:
        raise HelperError(
            "NoSolid",
            f"{os.path.basename(path)} contains no solid body (only surfaces or curves).",
            "Export the part as a closed solid; surface models cannot be meshed with tetrahedra.",
        )
    if len(volumes) > 1:
        gmsh.model.occ.fragment([(3, v) for v in volumes[:1]], [(3, v) for v in volumes[1:]])
        gmsh.model.occ.synchronize()
        volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    return volumes


def model_diagonal() -> float:
    xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.getBoundingBox(-1, -1)
    return float(np.linalg.norm([xmax - xmin, ymax - ymin, zmax - zmin]))


def face_id(tag: int) -> str:
    return f"f{tag}"


def edge_id(tag: int) -> str:
    return f"e{tag}"


def body_id(tag: int) -> str:
    return f"b{tag}"
