import {
  LOAD_KIND,
  LOAD_KINDS,
  SUPPORT_KIND,
  SUPPORT_KINDS,
  CONNECTOR_KIND,
  CONTACT_KIND,
  THERMAL_KIND,
  SHELL_KIND,
  BEAM_KIND,
  IDEALISE_KIND,
  decodeCommand,
  makeItemId,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { type Item, type Study, checkStudy, itemsOf, parseStudy, serializeStudy } from "../src"
import { human } from "./fixtures"
import { bracketStudy, expectFailure, tryApply } from "./helpers"
import { readJson } from "./json"

/*
 * Every planned kind is declared; one this build cannot apply is refused in plain words, whether
 * it is added, edited into an item, or read from a study a newer build wrote
 * (docs/specs/loads-elements-results/00-prep-kind-registries.md).
 */

const unbuilt = <K extends string>(
  kinds: readonly K[],
  table: { readonly [P in K]: { readonly available: boolean } },
) => kinds.filter((k) => !table[k].available)

describe("kinds this build cannot apply", () => {
  it("are refused when added, with KindNotAvailable naming the kind, and change nothing", () => {
    const study = bracketStudy()
    const examples = [
      ...unbuilt(LOAD_KINDS, LOAD_KIND).map(
        (k) => [LOAD_KIND[k].noun, LOAD_KIND[k].examples[0]] as const,
      ),
      ...unbuilt(SUPPORT_KINDS, SUPPORT_KIND).map(
        (k) => [SUPPORT_KIND[k].noun, SUPPORT_KIND[k].examples[0]] as const,
      ),
      [CONTACT_KIND.shrinkFit.noun, CONTACT_KIND.shrinkFit.examples[0]] as const,
      [CONNECTOR_KIND.bolt.noun, CONNECTOR_KIND.bolt.examples[0]] as const,
      [THERMAL_KIND.convection.noun, THERMAL_KIND.convection.examples[0]] as const,
      [SHELL_KIND.noun, SHELL_KIND.examples[0]] as const,
      [BEAM_KIND.noun, BEAM_KIND.examples[0]] as const,
      [IDEALISE_KIND.noun, IDEALISE_KIND.examples[0]] as const,
    ]
    expect(examples.length).toBeGreaterThan(10)
    for (const [noun, example] of examples) {
      const error = expectFailure(tryApply(study, example))
      expect(error._tag, JSON.stringify(example)).toBe("KindNotAvailable")
      expect(error.message).toBe(`This build cannot apply ${noun} yet.`)
    }
  })

  it("names the kinds of the same command this build does apply", () => {
    const error = expectFailure(tryApply(bracketStudy(), LOAD_KIND.torque.examples[0]))
    expect(error.fix).toContain('"force", "pressure", "gravity", "bearing", "remote"')
  })

  it("are refused when an edit would change an item into one", () => {
    const error = expectFailure(
      tryApply(bracketStudy(), {
        cmd: "item.update",
        id: "support-1",
        patch: { kind: "symmetry" },
      }),
    )
    expect(error._tag).toBe("KindNotAvailable")
  })

  it("are a study.check error in a study a newer build wrote, so study.run refuses", () => {
    const study = bracketStudy()
    const [load] = itemsOf(study, "load")
    const torque = decodeCommand(LOAD_KIND.torque.examples[0])
    if (load === undefined || Result.isFailure(torque) || torque.success.cmd !== "load.add")
      throw new Error("setup")
    if (load.target === null || !("target" in torque.success)) throw new Error("setup")
    const item: Item = {
      id: makeItemId("load", 2),
      kind: "load",
      command: torque.success,
      target: load.target,
      suppressed: false,
      createdBy: human,
    } as Item
    const newer: Study = { ...study, items: [...study.items, item] }
    const problem = checkStudy(newer).find((p) => p.code === "KindNotAvailable")
    expect(problem).toMatchObject({ severity: "error", items: ["load-2"] })
    expect(problem?.message).toBe("Torque-2: This build cannot apply a torque yet.")
    expect(checkStudy(study).some((p) => p.code === "KindNotAvailable")).toBe(false)
  })
})

describe("study files", () => {
  it("store only the counters a v3 file always had while the new kinds are unused", () => {
    const text = serializeStudy(bracketStudy())
    const counters = readJson(
      Schema.Struct({ counters: Schema.Record(Schema.String, Schema.Number) }),
      text,
    ).counters
    expect(Object.keys(counters)).toEqual(["support", "load", "refine"])
    const read = parseStudy(text)
    if (Result.isFailure(read)) throw new Error(read.failure.message)
    expect(read.success.counters).toMatchObject({ support: 1, load: 1, contact: 0, beam: 0 })
    expect(serializeStudy(read.success)).toBe(text)
  })
})
