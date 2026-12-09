"""Shared plumbing for the Loadpath Gmsh helpers.

Protocol: one JSON request on stdin, one JSON response on stdout, logs on stderr.
The response is {"ok": true, "value": ...} or {"ok": false, "error": {"code", "message", "fix"}}.
Gmsh and OpenCASCADE print to file descriptor 1 from C++, so fd 1 is pointed at stderr while the
helper runs and the response is written to a saved copy of the original stdout.
"""

from __future__ import annotations

import json
import os
import re
import sys
import traceback
from dataclasses import dataclass, field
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
class Overlap:
    """Two bodies of the file that share volume: never fused, so each keeps its own CAD shape."""

    a: int
    b: int
    volume: float

    def describe(self) -> dict[str, Any]:
        return {"a": body_id(self.a), "b": body_id(self.b), "volume": round(self.volume, 6)}


@dataclass(frozen=True)
class LoadedStep:
    """The volumes of a loaded STEP file, and the shell closure that made them, if one did."""

    volumes: list[int]
    closed: ClosedShell | None
    # The length unit the file says it is in: "mm", "cm", "m", "in", "ft", "other" or None.
    declared_unit: str | None = None
    # Pairs of bodies that overlap, left out of the fragment that bonds touching bodies.
    overlaps: tuple[Overlap, ...] = ()
    # The label path OpenCASCADE read for each volume from the file, by tag (fragmenting drops it).
    labels: dict[int, str] = field(default_factory=dict)


# Millimetres per unit, for the units a person can ask a file's lengths to be read in.
MM_PER_UNIT = {"mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4, "ft": 304.8}
SI_PREFIX_UNITS = {".MILLI.": "mm", ".CENTI.": "cm", "$": "m"}
CONVERSION_UNITS = {"INCH": "in", "FOOT": "ft", "MILLIMETRE": "mm", "MILLIMETER": "mm", "CENTIMETRE": "cm", "METRE": "m"}
# The header and the unit entities sit at the start and the end of a STEP file; reading the
# whole of a large file for them is wasteful, so the end is read from here back.
UNIT_TAIL_BYTES = 4_000_000
ENTITY = re.compile(r"#(\d+)\s*=\s*(.*?);\s*(?=#\d+\s*=|ENDSEC)", re.S)


def declared_unit(path: str) -> str | None:
    """The length unit a STEP file declares (ISO 10303-41 unit entities), or None if it names none.

    The unit is the LENGTH_UNIT entity the geometric context assigns: SI_UNIT(.MILLI.,.METRE.) is
    mm, SI_UNIT($,.METRE.) m, CONVERSION_BASED_UNIT('INCH', ...) in. A prefix or name Loadpath does
    not read lengths in is "other".
    """
    with open(path, "rb") as fh:
        head = fh.read(UNIT_TAIL_BYTES)
        fh.seek(0, os.SEEK_END)
        size = fh.tell()
        fh.seek(max(0, size - UNIT_TAIL_BYTES))
        tail = fh.read() if size > UNIT_TAIL_BYTES else b""
    text = (head + tail).decode("latin-1")
    entities = {int(n): " ".join(body.split()) for n, body in ENTITY.findall(text)}
    lengths = {n: body for n, body in entities.items() if "LENGTH_UNIT(" in body.upper()}
    if not lengths:
        return None
    assigned = [int(r) for body in entities.values() if "GLOBAL_UNIT_ASSIGNED_CONTEXT" in body.upper() for r in re.findall(r"#(\d+)", body.upper().split("GLOBAL_UNIT_ASSIGNED_CONTEXT", 1)[1])]
    chosen = next((lengths[n] for n in assigned if n in lengths), next(iter(lengths.values())))
    body = chosen.upper()
    converted = re.search(r"CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'", body)
    if converted:
        return CONVERSION_UNITS.get(converted.group(1).strip(), "other")
    si = re.search(r"SI_UNIT\s*\(\s*([^,]*?)\s*,\s*\.METRE\.\s*\)", body)
    if si:
        return SI_PREFIX_UNITS.get(si.group(1), "other")
    return "other"


def scale_for(path: str, declared: str | None, units: str | None) -> float:
    """The factor that reads a file declared in `declared` as `units` (1 when no `units` is asked)."""
    if units is None:
        return 1.0
    if units not in MM_PER_UNIT:
        raise HelperError("BadRequest", f"'{units}' is not a length unit Loadpath reads files in.", "Use mm, cm, m, in or ft.")
    if declared not in MM_PER_UNIT:
        raise HelperError(
            "GeometryImportFailed",
            f"{os.path.basename(path)} {'names no length unit' if declared is None else 'is in a length unit Loadpath cannot convert from'}, so its lengths cannot be read as {units}.",
            "Re-export the part from CAD in mm, and import it without units.",
        )
    return MM_PER_UNIT[units] / MM_PER_UNIT[declared]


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


def load_step(path: str, units: str | None = None) -> LoadedStep:
    """Load a STEP file into a fresh model and return its volumes and the unit it declares.

    Import and meshing both call this, so entity tags (and therefore FaceIds) agree between them:
    the shell closure is deterministic for the same file. OpenCASCADE converts the declared unit
    to mm; `units` reads the file's lengths as that unit instead, whatever it declares
    (Geometry.OCCScaling, applied after the conversion).
    """
    if not os.path.isfile(path):
        raise HelperError("FileNotFound", f"No file at {path}.", "Check the path; it must point to a .step or .stp file.")
    declared = declared_unit(path)
    scale = scale_for(path, declared, units)
    gmsh.initialize(readConfigFiles=False)
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.option.setNumber("General.Verbosity", 2)
    gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
    gmsh.option.setNumber("Geometry.OCCScaling", scale)
    log("stage: reading the STEP file")
    import_shapes(path)
    closed = None
    if not gmsh.model.getEntities(3):
        closed = close_shells(path)
    volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    labels = {v: gmsh.model.getEntityName(3, v) for v in volumes}
    overlaps: tuple[Overlap, ...] = ()
    if len(volumes) > 1:
        overlaps = find_overlaps(path, volumes)
        apart = {o.a for o in overlaps} | {o.b for o in overlaps}
        bonded = [v for v in volumes if v not in apart]
        # Touching bodies are fragmented so they share their faces and mesh with shared nodes
        # (bonded). Overlapping bodies are left out: a fragment would make their shared volume one
        # piece of both, fusing them without a word (an interference fit solved as glued).
        if len(bonded) > 1:
            gmsh.model.occ.fragment([(3, v) for v in bonded[:1]], [(3, v) for v in bonded[1:]])
            gmsh.model.occ.synchronize()
        volumes = [tag for _, tag in gmsh.model.getEntities(3)]
    return LoadedStep(volumes, closed, declared, overlaps, labels)


# Shared volume below this share of the smaller body is round-off of touching faces, not overlap.
OVERLAP_SHARE = 1e-9


def boxes_overlap(a: int, b: int) -> bool:
    """Whether the bounding boxes of two volumes share volume (touching boxes share only a face)."""
    la, lb = gmsh.model.occ.getBoundingBox(3, a), gmsh.model.occ.getBoundingBox(3, b)
    gap = 1e-6 * model_diagonal()
    return all(min(la[k + 3], lb[k + 3]) - max(la[k], lb[k]) > gap for k in range(3))


def find_overlaps(path: str, volumes: list[int]) -> tuple[Overlap, ...]:
    """The pairs of `volumes` that share volume, with how much.

    OpenCASCADE's fragment says which input each piece came from (`outDimTagsMap`): a piece listed
    under two inputs is their overlap. The fragment runs on a second copy of the file in a model of
    its own, so the real model's tags (and therefore face ids) are the ones a file without overlaps
    has always had. Pairs whose boxes do not share volume cannot overlap, so a file of touching or
    separate bodies is never read twice.
    """
    pairs = [(a, b) for i, a in enumerate(volumes) for b in volumes[i + 1 :] if boxes_overlap(a, b)]
    if not pairs:
        return ()
    current = gmsh.model.getCurrent()
    gmsh.model.add("overlap-probe")
    try:
        gmsh.model.occ.importShapes(path)
        gmsh.model.occ.synchronize()
        copies = [tag for _, tag in gmsh.model.getEntities(3)]
        if len(copies) != len(volumes):
            log(f"warning: the overlap probe read {len(copies)} bodies, not {len(volumes)}; overlaps are not checked")
            return ()
        _, owners_of_input = gmsh.model.occ.fragment([(3, copies[0])], [(3, c) for c in copies[1:]])
        gmsh.model.occ.synchronize()
        owners: dict[int, list[int]] = {}
        for index, pieces in enumerate(owners_of_input):
            for _, piece in pieces:
                owners.setdefault(piece, []).append(index)
        shared: dict[tuple[int, int], float] = {}
        for piece, inputs in owners.items():
            for i, a in enumerate(inputs):
                for b in inputs[i + 1 :]:
                    key = (volumes[a], volumes[b])
                    shared[key] = shared.get(key, 0.0) + float(gmsh.model.occ.getMass(3, piece))
    finally:
        gmsh.model.remove()
        gmsh.model.setCurrent(current)
    found = []
    for (a, b), volume in sorted(shared.items()):
        smaller = min(gmsh.model.occ.getMass(3, a), gmsh.model.occ.getMass(3, b))
        if volume > OVERLAP_SHARE * smaller:
            log(f"warning: {body_id(a)} and {body_id(b)} overlap by {volume:.6g} mm3; they are not fused")
            found.append(Overlap(a, b, volume))
    return tuple(found)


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
