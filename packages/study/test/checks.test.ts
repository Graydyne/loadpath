import { describe, expect, it } from "vitest"
import { attachGeometry, checkStudy, emptyStudy, hasErrors } from "../src"
import { bracket, bracketWithLooseBlock } from "./fixtures"
import { applyAll, bracketStudy, withGeometry } from "./helpers"

const codes = (study: Parameters<typeof checkStudy>[0]) => checkStudy(study).map((p) => p.code)

const withBasics = (commands: readonly unknown[], index = bracket()) =>
  applyAll(withGeometry(index), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ...commands,
  ])

describe("checkStudy", () => {
  it("reports every missing piece of an empty study, each with a fix", () => {
    const problems = checkStudy(emptyStudy)
    expect(problems.map((p) => p.code)).toEqual([
      "NoGeometry",
      "NoMaterial",
      "NoSupports",
      "NoLoads",
    ])
    expect(problems.every((p) => p.severity === "error" && p.fix.length > 0)).toBe(true)
    expect(hasErrors(problems)).toBe(true)
  })

  it("passes a complete bracket study", () => {
    expect(checkStudy(bracketStudy())).toEqual([])
  })

  it("ignores suppressed supports", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "item.suppress", id: "support-1", suppressed: true },
    ])
    expect(codes(study)).toEqual(["NoSupports"])
  })

  it("flags a single sliding support: the part can slide in-plane and spin", () => {
    const problems = checkStudy(
      withBasics([{ cmd: "support.add", kind: "sliding", target: "face.bottom" }]),
    )
    const under = problems.find((p) => p.code === "UnderConstrained")
    expect(under?.message).toContain("3 rigid-body motions")
    expect(under?.message).toContain("slide along")
    expect(under?.message).toContain("rotate about an axis along Z")
    expect(under?.items).toEqual(["support-1"])
  })

  it("flags one pinned hole: free to rotate about the hole axis", () => {
    const under = checkStudy(
      withBasics([{ cmd: "support.add", kind: "pinned", target: "hole1" }]),
    ).find((p) => p.code === "UnderConstrained")
    expect(under?.message).toContain("1 rigid-body motion free")
    expect(under?.message).toMatch(/rotate about an axis along Z through \(35, 12, [\d.]+\) mm/)
  })

  it("carries each free motion's direction and axis point, so a picture can show it", () => {
    const under = checkStudy(
      withBasics([{ cmd: "support.add", kind: "pinned", target: "hole1" }]),
    ).find((p) => p.code === "UnderConstrained")
    const [turn] = under?.motions ?? []
    expect(turn).toMatchObject({ kind: "turn", axis: "Z" })
    if (turn?.kind !== "turn") throw new Error("one pinned hole leaves a turn free")
    expect(Math.abs(turn.vector[2])).toBeCloseTo(1)
    expect(turn.through[0]).toBeCloseTo(35)
    expect(turn.through[1]).toBeCloseTo(12)
    const slides = checkStudy(
      withBasics([{ cmd: "support.add", kind: "sliding", target: "face.bottom" }]),
    )
      .find((p) => p.code === "UnderConstrained")
      ?.motions?.filter((m) => m.kind === "slide")
    expect(slides?.length).toBe(2)
    for (const m of slides ?? []) expect(m.vector[2]).toBeCloseTo(0)
  })

  it("accepts two pinned, non-coaxial holes", () => {
    expect(
      codes(
        withBasics([{ cmd: "support.add", kind: "pinned", target: { query: { kind: "hole" } } }]),
      ),
    ).toEqual([])
  })

  it("accepts sliding supports on three orthogonal faces (symmetry style)", () => {
    const study = withBasics([
      { cmd: "support.add", kind: "sliding", target: "face.bottom" },
      { cmd: "support.add", kind: "sliding", target: "face.-X" },
      { cmd: "support.add", kind: "sliding", target: "face.-Y" },
    ])
    expect(codes(study)).toEqual([])
  })

  it("flags a body with no support path", () => {
    const study = withBasics(
      [{ cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } }],
      bracketWithLooseBlock(),
    )
    const free = checkStudy(study).filter((p) => p.code === "FreeBody")
    expect(free).toHaveLength(1)
    expect(free[0]?.message).toContain("Body b2 (6 faces)")
    expect(free[0]?.faces).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"])
    expect(free[0]?.fix).toContain('"c1"')
  })

  it("lets a frequency study leave a body free: its rigid modes are counted, not refused", () => {
    const study = applyAll(withGeometry(bracketWithLooseBlock()), [
      { cmd: "material.assign", material: "al-6061-t6" },
      // Holds the bracket and leaves the loose block free, which a static study refuses.
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } },
      { cmd: "study.set", analysis: { type: "modal" } },
    ])
    expect(codes(study)).not.toContain("FreeBody")
    expect(codes(study)).not.toContain("UnderConstrained")
    expect(codes(study)).not.toContain("NoSupports")
  })

  it("warns about pressures no material survives (unit slip)", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: "f3", value: "2 GPa" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p).toMatchObject({ severity: "warning", items: ["load-2"] })
    expect(p?.message).toContain("2 GPa")
  })

  it("warns about forces implying stress far beyond yield (N vs kN)", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "force", target: "face.top", value: "10000 kN", direction: "-Z" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p?.items).toEqual(["load-2"])
    expect(p?.message).toContain("over 100× the material's yield")
  })

  it("warns about absurd gravity", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "gravity", value: "9810 m/s^2", direction: "-Z" },
    ])
    expect(codes(study)).toContain("SuspiciousMagnitude")
  })

  it("warns when a load sits on a fixed face", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "force", target: "hole1", value: "10 N", direction: "+X" },
    ])
    const p = checkStudy(study).find((x) => x.code === "LoadOnSupportedFace")
    expect(p?.items).toEqual(["load-2", "support-1"])
    expect(p?.faces).toEqual(["f9", "f10"])
  })

  it("reports targets lost after a geometry change", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: "hole2", value: "1 MPa" },
    ])
    const changed = attachGeometry(study, bracket({ holes: [[35, 12]] })).study
    const p = checkStudy(changed).filter((x) => x.code === "SelectorUnresolved")
    expect(p.map((x) => x.items)).toContainEqual(["load-2"])
    expect(p.find((x) => x.items?.[0] === "load-2")?.severity).toBe("error")
  })

  it("asks to re-import a detached geometry", () => {
    const detached = {
      ...bracketStudy(),
      geometry: {
        status: "detached" as const,
        source: { kind: "step" as const, path: "bracket.step", sha256: "x", up: "+Z" as const },
      },
    }
    const p = checkStudy(detached)[0]
    expect(p?.code).toBe("NoGeometry")
    expect(p?.fix).toContain('"path":"bracket.step"')
  })
})
