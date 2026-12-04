"""Ball-field mesh refinement: elements of at most `size` inside a ball, growing back outside it.

Request entry: {"by": "around", "around": {"center": [x, y, z], "radius": r}, "size": s} (mm).
"""

from __future__ import annotations

from typing import Any

import gmsh

from common import HelperError


def ball_field(refinement: dict[str, Any], global_size: float) -> int:
    """Add a Gmsh Ball field for one refinement and return its tag (for the background Min field)."""
    around = refinement.get("around")
    center = around.get("center") if isinstance(around, dict) else None
    radius = around.get("radius") if isinstance(around, dict) else None
    size = refinement.get("size")
    valid = (
        isinstance(center, list)
        and len(center) == 3
        and all(isinstance(c, (int, float)) for c in center)
        and isinstance(radius, (int, float))
        and radius > 0
        and isinstance(size, (int, float))
        and size > 0
    )
    if not valid:
        raise HelperError(
            "BadRequest",
            "A ball refinement needs a center [x, y, z], a positive radius and a positive size.",
            'Send {"by": "around", "around": {"center": [0, 0, 0], "radius": 5}, "size": 0.5}.',
        )
    field = gmsh.model.mesh.field.add("Ball")
    for axis, value in zip("XYZ", center):
        gmsh.model.mesh.field.setNumber(field, f"{axis}Center", float(value))
    gmsh.model.mesh.field.setNumber(field, "Radius", float(radius))
    gmsh.model.mesh.field.setNumber(field, "VIn", float(size))
    gmsh.model.mesh.field.setNumber(field, "VOut", float(global_size))
    # Grow over three local sizes per unit of size difference, like the face refinement's ramp.
    gmsh.model.mesh.field.setNumber(field, "Thickness", 3.0 * max(global_size - float(size), 0.0))
    return field
