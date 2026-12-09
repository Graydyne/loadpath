import { decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { bodyChoices, bodyName, materialTarget } from "../src/lib/material-target"
import type { StudySnapshot } from "../src/protocol"

/*
 * The Material panel's "Apply to" is material.assign's `target`, as an agent writes it (agent
 * parity, assemblies spec 01).
 */

const body = (handle: string, words: string, material: string | null) => ({
  id: handle,
  handle,
  name: null,
  words,
  volume: 1,
  bbox: { min: [0, 0, 0] as const, max: [1, 1, 1] as const },
  centroid: [0, 0, 0] as const,
  faces: [],
  material: material === null ? null : { name: material, own: true },
})

const geometry = (bodies: readonly ReturnType<typeof body>[]) =>
  ({ geometry: { status: "loaded", bodies } }) as unknown as Pick<StudySnapshot, "geometry">

/** The command the panel sends for these ticked bodies, decoded as an agent's would be. */
const sent = (handles: readonly string[]) => {
  const target = materialTarget(handles)
  return Result.getOrThrow(
    decodeCommand({
      cmd: "material.assign",
      material: "steel-a36",
      ...(target === undefined ? {} : { target }),
    }),
  )
}

describe("Apply to", () => {
  it("lists an assembly's bodies in words with their materials, and none for one part", () => {
    expect(
      bodyChoices(
        geometry([
          body("body1", "the steel strip", "Steel"),
          body("body2", "the larger body", null),
        ]),
      ),
    ).toEqual([
      { handle: "body1", label: "Steel strip · Steel" },
      { handle: "body2", label: "Larger body · no material" },
    ])
    expect(bodyChoices(geometry([body("body1", "the part", "Steel")]))).toEqual([])
    expect(bodyName("the steel strip")).toBe("Steel strip")
  })

  it("is the target an agent would send: none, one handle, or several names", () => {
    expect(sent([])).not.toHaveProperty("target")
    expect(sent(["body2"])).toMatchObject({ target: { by: "name", name: "body2" } })
    expect(sent(["body1", "body2"])).toMatchObject({ target: { by: "names" } })
  })
})
