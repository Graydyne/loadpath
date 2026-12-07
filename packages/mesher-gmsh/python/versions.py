"""Report the Gmsh and OpenCASCADE releases this helper runs with (for a draft issue report)."""

from __future__ import annotations

from typing import Any

import gmsh

from common import serve, versions


def build(_request: dict[str, Any]) -> dict[str, str]:
    gmsh.initialize(readConfigFiles=False)
    return versions()


if __name__ == "__main__":
    serve(build)
