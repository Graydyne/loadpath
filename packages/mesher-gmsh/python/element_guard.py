"""A cap on the elements one mesh may have, so a mesh size far too small for the part stops early.

The TypeScript side works the cap out from the memory the mesher may hold (`meshLimits`) and sends
it as `maxElements`, with the bulk density of its estimate as `elementsPerCell`. Three checks, from
cheapest to latest:
- before meshing, the part's volume at the global size alone (elementsPerCell * V / h^3);
- while Gmsh meshes, the points it asks the size callback about: one per surface node in 2D, and
  in 3D one per 8 to 16 tetrahedra (measured on the examples), so 3D stops near the cap;
- after the linear volume mesh, its tetrahedra, before second order adds its midside nodes.
Gmsh has no option that caps elements and drops exceptions raised in callbacks, so the callback
check answers and exits (`common.abort`).
"""

from __future__ import annotations

from common import HelperError, abort, log

# Fewest tetrahedra per 3D size-callback call measured (8.8 to 16 on the examples).
TETS_PER_3D_CALL = 8

FIX = (
    "Use a coarser global mesh size, and refine locally (on the faces or around the point where the "
    "stress matters) instead of shrinking the whole mesh."
)


def too_large(message: str) -> HelperError:
    return HelperError("MeshTooLarge", message, FIX)


class ElementGuard:
    def __init__(self) -> None:
        self.max_elements: int | None = None
        self.calls = {0: 0, 1: 0, 2: 0, 3: 0}

    def configure(self, max_elements: int | None) -> None:
        self.max_elements = max_elements

    def check_bulk(self, volume: float, global_size: float, elements_per_cell: float) -> None:
        """Refuse before meshing when the part's volume alone at the global size is over the cap."""
        if self.max_elements is None:
            return
        bulk = elements_per_cell * volume / global_size**3
        if bulk > self.max_elements:
            raise too_large(
                f"At {global_size:g} mm this part ({volume:.4g} mm3) would have about {bulk:.3g} elements, "
                f"more than the {self.max_elements:,} this computer's memory allows, so meshing was not started."
            )

    def start(self) -> None:
        """A new Gmsh generate() starts: count its calls from zero."""
        self.calls = {0: 0, 1: 0, 2: 0, 3: 0}

    def count(self, dim: int) -> None:
        """One size-callback call; stops the helper once the mesh being made is past the cap."""
        if self.max_elements is None:
            return
        self.calls[dim] = self.calls.get(dim, 0) + 1
        over = (dim == 2 and self.calls[2] > self.max_elements) or (
            dim == 3 and self.calls[3] * TETS_PER_3D_CALL > self.max_elements
        )
        if over:
            stage = "surface" if dim == 2 else "volume"
            abort(
                too_large(
                    f"Gmsh was making a {stage} mesh of more than the {self.max_elements:,} elements this "
                    "computer's memory allows, so meshing was stopped."
                )
            )

    def check_tets(self, tets: int) -> None:
        """Refuse a linear volume mesh over the cap before second order makes it larger still."""
        if self.max_elements is not None and tets > self.max_elements:
            log(f"{tets} tetrahedra, over the cap of {self.max_elements}")
            raise too_large(
                f"Gmsh made {tets:,} elements, more than the {self.max_elements:,} this computer's memory "
                "allows, so meshing was stopped."
            )


GUARD = ElementGuard()
