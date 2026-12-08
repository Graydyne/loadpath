import type { FaceInfo, GeometryIndex } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { Result } from "effect"
import { detectUp, emptyStudy, parseStudy, serializeStudy, stepProducer } from "../src"
import { bracket } from "./fixtures"
import { apply, expectFailure, tryApply, withGeometry } from "./helpers"

const header = (preprocessor: string, system: string) =>
  `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('a part'),'2;1');
FILE_NAME('bracket.step','2026-01-01T00:00:00',('Author'),('Org'),
  '${preprocessor}','${system}','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
`

/** A vector turned a quarter about X: (x, y, z) → (x, z, −y). */
const t = (v: readonly [number, number, number]): [number, number, number] => [v[0], v[2], -v[1]]

/** The bracket turned so it stands on Y: every normal and centroid (x, y, z) → (x, −z, y)… */
const turnedToY = (index: GeometryIndex): GeometryIndex => {
  return {
    ...index,
    faces: index.faces.map((f): FaceInfo =>
      f.kind === "plane"
        ? { ...f, centroid: t(f.centroid), normal: t(f.normal) }
        : { ...f, centroid: t(f.centroid) },
    ),
  }
}

const withSource = (index: GeometryIndex, producer: string | null): GeometryIndex => ({
  ...index,
  source: { ...index.source, ...(producer === null ? {} : { producer }) },
})

const upOf = (index: GeometryIndex) => {
  const s = withGeometry(index)
  return s.geometry.status === "none" ? null : s.geometry.source.up
}

describe("which way a part stands", () => {
  it("reads the program from a STEP header", () => {
    expect(stepProducer(header("SwSTEP 2.0", "SOLIDWORKS 2024"))).toBe(
      "SwSTEP 2.0 / SOLIDWORKS 2024",
    )
    expect(stepProducer(header("", "Open CASCADE 8.0"))).toBe("Open CASCADE 8.0")
    expect(stepProducer("ISO-10303-21;\nDATA;\n")).toBeNull()
  })

  it("opens a SolidWorks file with Y up, whatever its shape", () => {
    const sw = header("SwSTEP 2.0", "SolidWorks 2024")
    expect(detectUp({ producer: stepProducer(sw), faces: bracket().faces })).toBe("+Y")
    expect(upOf(withSource(bracket(), stepProducer(sw)))).toBe("+Y")
  })

  it("opens a file from an unknown program by how its flat faces rest", () => {
    expect(upOf(withSource(bracket(), "Open CASCADE 8.0"))).toBe("+Z")
    expect(upOf(withSource(turnedToY(bracket()), "Open CASCADE 8.0"))).toBe("+Y")
    // Nothing to judge by: Loadpath's default.
    expect(detectUp({ producer: null, faces: [] })).toBe("+Z")
  })

  it("keeps the way up when the same file is imported again", () => {
    const shown = apply(withGeometry(), { cmd: "study.set", up: "+Y" }).study
    const again = withGeometry(bracket(), shown)
    expect(again.geometry.status !== "none" && again.geometry.source.up).toBe("+Y")
  })
})

describe("study.set up", () => {
  it("turns only the view: the geometry, its names and the history keep the file's axes", () => {
    const before = withGeometry()
    const after = apply(before, { cmd: "study.set", up: "+Y" })
    expect(after.entry.sentence).toBe("Changed the view's up axis: +Z → +Y")
    const g = (s: typeof before) => (s.geometry.status === "loaded" ? s.geometry.geometry : null)
    expect(g(after.study)?.index.faces).toBe(g(before)?.index.faces)
    expect(g(after.study)?.features).toEqual(g(before)?.features)
  })

  it("is saved with the study, and a Z-up study's file does not change", () => {
    const zUp = withGeometry()
    expect(serializeStudy(zUp)).not.toContain('"up"')
    const yUp = apply(zUp, { cmd: "study.set", up: "+Y" }).study
    const text = serializeStudy(yUp)
    expect(text).toContain('"up": "+Y"')
    const back = parseStudy(text, "bracket.loadpath.json")
    expect(
      Result.isSuccess(back) && back.success.geometry.status === "detached"
        ? back.success.geometry.source.up
        : null,
    ).toBe("+Y")
    expect(serializeStudy(Result.getOrThrow(back))).toBe(text)
  })

  it("needs a part", () => {
    expect(expectFailure(tryApply(emptyStudy, { cmd: "study.set", up: "+Y" }))._tag).toBe(
      "NoGeometry",
    )
  })
})
