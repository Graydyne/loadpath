"""Which face pairs of hertz-sphere.step touch, with each face's kind (what interfaces.py near() ranks)."""
import sys
import gmsh

gmsh.initialize()
gmsh.option.setNumber("General.Terminal", 0)
gmsh.model.occ.importShapes(sys.argv[1])
gmsh.model.occ.synchronize()
vols = [v for _, v in gmsh.model.getEntities(3)]
faces = {v: [s for _, s in gmsh.model.getBoundary([(3, v)], oriented=False)] for v in vols}
a, b = vols
for fa in faces[a]:
    for fb in faces[b]:
        d, *_ = gmsh.model.occ.getDistance(2, fa, 2, fb)
        if d < 1e-6:
            ta, tb = gmsh.model.getType(2, fa), gmsh.model.getType(2, fb)
            ca = gmsh.model.occ.getCenterOfMass(2, fa)
            cb = gmsh.model.occ.getCenterOfMass(2, fb)
            print(f"face {fa} ({ta}, centre {tuple(round(x, 1) for x in ca)}) - face {fb} ({tb}, centre {tuple(round(x, 1) for x in cb)}): d = {d:.2e}")
gmsh.finalize()
