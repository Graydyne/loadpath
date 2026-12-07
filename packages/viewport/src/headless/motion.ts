import type { FreeMotion } from "@loadpath/contracts"
import { applyPose, motionMarks, motionPose } from "../free-motion"
import { type Projection, project, type V3 } from "./camera"
import { fillConvex, type Rgb8, strokeLine } from "./image"
import type { PreparedMesh } from "./mesh"
import type { Target } from "./raster"

/*
 * The app's free-motion ghost (FreeMotionGhost) in a still picture: the part's feature edges at
 * the full pose of each free motion, see-through over the part, and the arrow or arc showing the
 * way, all from `free-motion.ts`.
 */

const partOf = (mesh: PreparedMesh) => ({
  centre: [
    (mesh.bboxMin[0] + mesh.bboxMax[0]) / 2,
    (mesh.bboxMin[1] + mesh.bboxMax[1]) / 2,
    (mesh.bboxMin[2] + mesh.bboxMax[2]) / 2,
  ] as V3,
  diagonal: mesh.diagonal,
})

const vertex = (mesh: PreparedMesh, i: number): V3 => [
  mesh.positions[i * 3] ?? 0,
  mesh.positions[i * 3 + 1] ?? 0,
  mesh.positions[i * 3 + 2] ?? 0,
]

/** World points the drawing reaches, so the camera fit leaves room for the moved ghost. */
export function motionReach(motions: readonly FreeMotion[], mesh: PreparedMesh): V3[] {
  const part = partOf(mesh)
  const corners: V3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [
    k & 1 ? mesh.bboxMax[0] : mesh.bboxMin[0],
    k & 2 ? mesh.bboxMax[1] : mesh.bboxMin[1],
    k & 4 ? mesh.bboxMax[2] : mesh.bboxMin[2],
  ])
  return [
    ...motions.flatMap((m) => corners.map((c) => applyPose(motionPose(m, 1, part), c))),
    ...motionMarks(motions, part).flatMap((m) => m.path),
  ]
}

/** Draw the ghost outlines, then the arrows and arcs, over the part (supersampled buffer). */
export function drawMotions(
  target: Target,
  motions: readonly FreeMotion[],
  mesh: PreparedMesh,
  p: Projection,
  color: Rgb8,
  px: number,
): void {
  const img = target.color
  const part = partOf(mesh)
  const at = (v: V3): readonly [number, number] => {
    const [x, y] = project(p, v[0], v[1], v[2])
    return [x, y]
  }
  for (const m of motions) {
    const pose = motionPose(m, 1, part)
    const e = mesh.edges
    for (let i = 0; i + 1 < e.length; i += 2) {
      const a = at(applyPose(pose, vertex(mesh, e[i] ?? 0)))
      const b = at(applyPose(pose, vertex(mesh, e[i + 1] ?? 0)))
      strokeLine(img, a, b, 1.2 * px, color, 0.55)
    }
  }
  for (const mark of motionMarks(motions, part)) {
    const pts = mark.path.map(at)
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      if (a && b) strokeLine(img, a, b, 2.4 * px, color)
    }
    const tip = at(mark.tip)
    const back = at([
      mark.tip[0] - mark.dir[0] * part.diagonal * 0.05,
      mark.tip[1] - mark.dir[1] * part.diagonal * 0.05,
      mark.tip[2] - mark.dir[2] * part.diagonal * 0.05,
    ])
    const len = Math.hypot(tip[0] - back[0], tip[1] - back[1])
    if (len < 1e-6) continue
    const ux = (tip[0] - back[0]) / len
    const uy = (tip[1] - back[1]) / len
    const head = Math.max(10 * px, len)
    const w = head * 0.45
    const bx = tip[0] - ux * head
    const by = tip[1] - uy * head
    fillConvex(
      img,
      [
        [tip[0], tip[1]],
        [bx - uy * w, by + ux * w],
        [bx + uy * w, by - ux * w],
      ],
      color,
    )
  }
}
