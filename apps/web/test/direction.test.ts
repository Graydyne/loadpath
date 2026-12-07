import { describe, expect, it } from "vitest"
import {
  type Author,
  type CommandJson,
  type FaceId,
  type Vec3,
  dot,
  scale,
  sub,
} from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { draftDirection, referenceTokens, resolveReference } from "../src/lib/direction"
import type { DirectionJson } from "../src/lib/load-command"
import { tokensToSelector } from "../src/lib/selection"
import { faceInfoMap, geometryNames } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"

/*
 * A direction taken from the part is drawn, while its panel is open, where the session will put
 * it once OK sends it; and a click on the part picks the face, hole or edge it is taken from.
 */

const you: Author = { kind: "human", name: "You" }

async function bracket(): Promise<{ client: MockSessionClient; snap: StudySnapshot }> {
  const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const setup: readonly CommandJson[] = [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
  ]
  for (const c of setup) {
    const r = await client.execute(c, you)
    if (!r.ok) throw new Error(r.error.message)
  }
  const s = await client.snapshot()
  if (!s.ok) throw new Error(s.error.message)
  return { client, snap: s.snapshot }
}

/** The direction the session gives a force with this direction, once applied. */
async function sessionDirection(client: MockSessionClient, direction: DirectionJson) {
  const r = await client.execute(
    { cmd: "load.add", kind: "force", target: "face.top", value: "100 N", direction },
    you,
  )
  if (!r.ok) throw new Error(r.error.message)
  const s = await client.snapshot()
  if (!s.ok) throw new Error(s.error.message)
  return s.snapshot.items.at(-1)?.direction
}

const same = (a: Vec3 | null | undefined, b: Vec3 | null | undefined) => {
  expect(a).toBeTruthy()
  expect(b).toBeTruthy()
  expect(dot(a ?? [0, 0, 0], b ?? [0, 0, 0])).toBeGreaterThan(0.9999)
}

const faceOf = (snap: StudySnapshot, name: string): FaceId => {
  const f = geometryNames(snap).find((n) => n.name === name)?.faces[0]
  if (f === undefined) throw new Error(`no ${name}`)
  return f
}

describe("directions taken from the part, in the app", () => {
  it.each<[string, DirectionJson]>([
    ["normal into the part", { normal: "face.top" }],
    ["normal, reversed", { normal: "face.top", reverse: true }],
    ["along a hole's axis", { along: "hole2" }],
  ])("draws %s where the session puts it", async (_, direction) => {
    const { client, snap } = await bracket()
    same(draftDirection(direction, snap), await sessionDirection(client, direction))
  })

  it("draws nothing for a reference that gives no direction, and says it in place words", async () => {
    const { snap } = await bracket()
    expect(draftDirection({ normal: "hole2" }, snap)).toBeNull()
    expect(draftDirection({ along: "face.top" }, snap)).toBeNull()
    const words = resolveReference({ normal: "face.top" }, snap)?.words ?? ""
    expect(words).toMatch(/^normal to .+, into the part, which is −Z \(down\)$/)
    expect(words).not.toMatch(/\bf\d+\b/)
  })

  it("picks the clicked face for normal, a whole hole for along, else the nearest edge", async () => {
    const { client, snap } = await bracket()
    const top = faceOf(snap, "face.top")
    expect(tokensToSelector(referenceTokens("normal", top, [0, 0, 0], snap))).toBe("face.top")
    const bore = faceOf(snap, "hole2")
    expect(tokensToSelector(referenceTokens("along", bore, [0, 0, 0], snap))).toBe("hole2")

    // A click on a flat face near one of its straight edges picks that edge: the face and its
    // neighbour across it, which the session loads along.
    const info = faceInfoMap(snap)
    const face = info.get(top)
    if (face?.kind !== "plane") throw new Error("face.top is not flat")
    const neighbour = face.adjacent
      .map((id) => info.get(id))
      .find((f) => f?.kind === "plane" && Math.abs(dot(f.normal, face.normal)) < 0.1)
    if (neighbour === undefined || neighbour.kind !== "plane") throw new Error("no square edge")
    // On the top face, half a millimetre short of where it meets the neighbour.
    const gap = dot(neighbour.normal, sub(face.centroid, neighbour.centroid)) + 0.5
    const near = sub(face.centroid, scale(neighbour.normal, gap))
    const along = tokensToSelector(referenceTokens("along", top, near, snap))
    expect(along).not.toBeNull()
    const direction: DirectionJson = { along: along ?? "" }
    const drawn = draftDirection(direction, snap)
    expect(Math.abs(dot(drawn ?? [0, 0, 0], face.normal))).toBeLessThan(0.01)
    expect(Math.abs(dot(drawn ?? [0, 0, 0], neighbour.normal))).toBeLessThan(0.01)
    same(drawn, await sessionDirection(client, direction))
  })
})
