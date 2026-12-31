import { describe, expect, it } from "vitest"
import {
  type Study,
  checkStudy,
  connectionsOf,
  gluedNotes,
  intentOf,
  loadedGeometry,
  parseStudy,
  serializeStudy,
  tiedPairs,
} from "../src"
import { type Meeting, agent, twoBlocks } from "./fixtures"
import { apply, applyAll, expectFailure, tryApply, withGeometry } from "./helpers"

/*
 * How the bodies of an assembly are joined (assemblies spec 02) at the study's boundary: the
 * default for each way two bodies meet, contact.set replacing it, and the checks that refuse a
 * connection nobody chose.
 */

const SETUP = [
  { cmd: "material.assign", material: "steel-a36" },
  { cmd: "support.add", kind: "fixed", target: "a1" },
  { cmd: "load.add", kind: "force", target: "b1", value: "100 N", direction: "+X" },
] as const

const blocks = (meet: Meeting): Study => applyAll(withGeometry(twoBlocks({ meet })), [...SETUP])

const connection = (study: Study) => {
  const geometry = loadedGeometry(study)
  if (geometry === null) throw new Error("no geometry")
  const [only, ...rest] = connectionsOf(study, geometry)
  if (only === undefined || rest.length > 0) throw new Error("expected one connection")
  return only
}

const problems = (study: Study) => checkStudy(study).filter((p) => p.severity === "error")
const codes = (study: Study) => problems(study).map((p) => p.code)

describe("the default for each way two bodies meet", () => {
  // The table of spec 02 §4, row by row: what solves, whether the run is refused, and why.
  const rows: readonly {
    readonly meet: Meeting
    readonly status: string
    readonly kind: string | null
    readonly proposal: string | null
    readonly reason: string
    readonly refusedWith: string | null
  }[] = [
    {
      meet: "touch",
      status: "default",
      kind: "bonded",
      proposal: null,
      reason:
        "The steel block and the larger body touch over 100 mm² of face, so they are bonded as if glued or welded.",
      refusedWith: null,
    },
    {
      meet: "pin",
      status: "proposed",
      kind: "bonded",
      proposal: "contact",
      reason:
        "The larger body fills the hole in the steel block exactly; bonded, so it cannot turn.",
      refusedWith: null,
    },
    {
      meet: "gap",
      status: "unconfirmed",
      kind: null,
      proposal: "bonded",
      reason:
        "The steel block and the larger body are 0.05 mm apart over 100 mm²: bond them across the gap?",
      refusedWith: "ConnectionUnconfirmed",
    },
    {
      meet: "near",
      status: "default",
      kind: "free",
      proposal: null,
      reason:
        "The steel block and the larger body are 0.2 mm apart, too far to bond without saying so, so they are not connected.",
      refusedWith: "FreeBody",
    },
    {
      meet: "clearance",
      status: "unconfirmed",
      kind: null,
      proposal: "contact",
      reason:
        "The larger body sits in the steel block with 0.03 mm clearance all round: contact, so it can push but not pull?",
      refusedWith: "ConnectionUnconfirmed",
    },
    {
      meet: "point",
      status: "unconfirmed",
      kind: null,
      proposal: "contact",
      reason:
        "The steel block and the larger body touch only at a point; bonding them there would make a singular joint, so set contact (they press but are not glued)?",
      refusedWith: "ConnectionUnconfirmed",
    },
    {
      meet: "press",
      status: "unconfirmed",
      kind: null,
      proposal: "bonded",
      reason:
        "The larger body is 0.012 mm larger than its hole in the steel block: a press fit. Bond it as one part?",
      refusedWith: "ConnectionUnconfirmed",
    },
    {
      meet: "overlap",
      status: "unconfirmed",
      kind: null,
      proposal: null,
      reason:
        "The steel block and the larger body share 12.5 mm³: the CAD has two parts in one place, and Loadpath does not fuse them.",
      refusedWith: "BodiesOverlap",
    },
  ]
  for (const row of rows) {
    it(`${row.meet}: ${row.status}${row.kind === null ? "" : `, ${row.kind}`}`, () => {
      const study = blocks(row.meet)
      const c = connection(study)
      expect({
        status: c.status,
        kind: c.kind,
        proposal: c.proposal?.cmd === "contact.set" ? c.proposal.kind : null,
        reason: c.reason,
      }).toEqual({
        status: row.status,
        kind: row.kind,
        proposal: row.proposal,
        reason: row.reason,
      })
      if (row.refusedWith === null) expect(codes(study)).toEqual([])
      else expect(codes(study)).toContain(row.refusedWith)
    })
  }

  it("proposes a command that confirms the pair, by body handle", () => {
    expect(connection(blocks("gap")).proposal).toEqual({
      cmd: "contact.set",
      kind: "bonded",
      between: ["body1", "body2"],
    })
  })
})

describe("contact.set", () => {
  it("confirms a proposal: the pair is set and the run is no longer refused", () => {
    const study = apply(blocks("gap"), {
      cmd: "contact.set",
      kind: "bonded",
      between: ["body1", "body2"],
    }).study
    const c = connection(study)
    expect(c).toMatchObject({ status: "set", kind: "bonded", item: "contact-1" })
    expect(c.reason).toBe("The steel block and the larger body are bonded across the 0.05 mm gap.")
    expect(codes(study)).not.toContain("ConnectionUnconfirmed")
  })

  it("sets a pair again by replacing its item, and says so", () => {
    const once = apply(blocks("gap"), {
      cmd: "contact.set",
      kind: "free",
      between: ["body1", "body2"],
    }).study
    const { study, entry } = apply(once, {
      cmd: "contact.set",
      kind: "bonded",
      between: ["body2", "body1"],
    })
    expect(study.items.filter((i) => i.kind === "contact").map((i) => i.id)).toEqual(["contact-2"])
    expect(entry.sentence).toBe(
      "Added a bonded connection between the larger body and the steel block; in place of the free (unjoined) pair between the steel block and the larger body",
    )
  })

  it("returns the pair to its default when its item is removed", () => {
    const set = apply(blocks("gap"), {
      cmd: "contact.set",
      kind: "bonded",
      between: ["body1", "body2"],
    }).study
    const removed = apply(set, { cmd: "item.remove", id: "contact-1" }).study
    expect(connection(removed).status).toBe("unconfirmed")
  })

  it("leaves a pair free on purpose: nothing joins them, so the loose body is free", () => {
    const study = apply(blocks("point"), {
      cmd: "contact.set",
      kind: "free",
      between: ["body1", "body2"],
    }).study
    expect(connection(study)).toMatchObject({ status: "set", kind: "free" })
    expect(codes(study)).toEqual(["FreeBody"])
  })

  it("refuses two sides that do not meet, saying what each does meet", () => {
    const error = expectFailure(
      tryApply(withGeometry(twoBlocks({ meet: "apart" })), {
        cmd: "contact.set",
        kind: "bonded",
        between: ["body1", "body2"],
      }),
    )
    expect(error._tag).toBe("NoInterface")
    expect(error.message).toBe(
      "The steel block and the larger body do not meet, so there is nothing to join. The steel block meets no other part. The larger body meets no other part.",
    )
  })

  it("refuses a kind that does not fit how the pair meets", () => {
    const point = expectFailure(
      tryApply(blocks("point"), {
        cmd: "contact.set",
        kind: "bonded",
        between: ["body1", "body2"],
      }),
    )
    expect(point.message).toContain("singular joint")
    const overlap = expectFailure(
      tryApply(blocks("overlap"), {
        cmd: "contact.set",
        kind: "free",
        between: ["body1", "body2"],
      }),
    )
    expect(overlap.message).toContain("share volume")
    // Touching bodies can be left free: the solve unzips their shared nodes (spec 04).
    tryApply(blocks("touch"), { cmd: "contact.set", kind: "free", between: ["body1", "body2"] })
  })

  it("is saved and read back with the study", () => {
    const study = apply(
      blocks("gap"),
      { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] },
      agent,
    ).study
    const reopened = parseStudy(serializeStudy(study))
    if (reopened._tag !== "Success") throw new Error("did not parse")
    const again = withGeometry(twoBlocks({ meet: "gap" }), reopened.success)
    expect(connection(again)).toMatchObject({ status: "set", kind: "bonded" })
  })
})

describe("the setup in words", () => {
  it("lists each connection after the material, with who set it", () => {
    const study = apply(
      blocks("gap"),
      { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] },
      agent,
    ).study
    const line = intentOf(study).find((l) => l.topic === "connection")
    expect(line).toMatchObject({
      sentence: "The steel block and the larger body are bonded across the 0.05 mm gap.",
      item: "contact-1",
      setBy: { author: agent },
    })
  })
})

describe("a body nobody connected", () => {
  it("is free, and the fix names the missing connection before a support", () => {
    const study = blocks("gap")
    const free = checkStudy(study).find((p) => p.code === "FreeBody")
    expect(free?.command).toEqual({
      cmd: "contact.set",
      kind: "bonded",
      between: ["body1", "body2"],
    })
    expect(free?.fix).toMatch(/^Confirm how the steel block meets the larger body/)
  })
})

describe("guard: no connection nobody chose", () => {
  // Every interface either solves by a stated default, is set by an item, or refuses the run.
  const meetings: readonly Meeting[] = [
    "touch",
    "pin",
    "overlap",
    "press",
    "gap",
    "near",
    "clearance",
    "point",
  ]
  for (const meet of meetings) {
    it(meet, () => {
      const study = blocks(meet)
      const c = connection(study)
      const refused = problems(study).some(
        (p) => p.code === "ConnectionUnconfirmed" || p.code === "BodiesOverlap",
      )
      expect(c.reason.length).toBeGreaterThan(0)
      expect(c.status === "unconfirmed").toBe(refused)
      if (c.status !== "unconfirmed") expect(c.kind).not.toBeNull()
    })
  }
})

const note = (study: Study) => {
  const geometry = loadedGeometry(study)
  if (geometry === null) throw new Error("no geometry")
  return gluedNotes(study, geometry)
}

describe("the result's note on parts glued only because they touch", () => {
  it("says what was assumed and what to set if the joint can open or slip", () => {
    expect(note(blocks("touch"))).toEqual([
      "The steel block and the larger body touch, so they were solved as glued together. If the joint can open or slip, set it to contact.",
    ])
  })

  it("does not offer contact in a study that cannot solve it", () => {
    const study = apply(blocks("touch"), {
      cmd: "study.set",
      analysis: { type: "modal", modes: 4 },
    }).study
    expect(note(study)).toEqual([
      "The steel block and the larger body touch, so they were solved as glued together.",
    ])
  })

  it("says nothing once someone has chosen, or when a bond crosses a gap", () => {
    expect(note(bonded("touch"))).toEqual([])
    expect(note(bonded("gap"))).toEqual([])
  })
})

const bonded = (meet: Meeting) =>
  apply(blocks(meet), { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] }).study

describe("a bond across a gap (assemblies spec 03)", () => {
  it("is tied across the measured gap, and the run is not refused", () => {
    const study = bonded("gap")
    const geometry = loadedGeometry(study)
    if (geometry === null) throw new Error("no geometry")
    expect(tiedPairs(study, geometry)).toMatchObject([{ gap: 0.05, item: "contact-1" }])
    expect(problems(study)).toEqual([])
  })

  it("warns, without refusing, that a bond farther than Loadpath proposes adds stiffness", () => {
    const warning = checkStudy(bonded("near")).find((p) => p.code === "TieGapTooLarge")
    expect(warning).toMatchObject({
      severity: "warning",
      message:
        "The steel block and the larger body are 0.2 mm apart: bonding them adds stiffness the CAD does not have.",
      items: ["contact-1"],
    })
    expect(codes(bonded("near"))).toEqual([])
  })

  it("needs no tie where the bodies share faces", () => {
    const study = bonded("touch")
    const geometry = loadedGeometry(study)
    if (geometry === null) throw new Error("no geometry")
    expect(tiedPairs(study, geometry)).toEqual([])
  })

  it("is refused in a modal or buckling study, which cannot tie yet", () => {
    const study = apply(bonded("gap"), { cmd: "study.set", analysis: { type: "modal" } }).study
    expect(problems(study).find((p) => p.code === "KindNotAvailable")?.message).toContain(
      "only a static study can bond them across the gap",
    )
  })
})
