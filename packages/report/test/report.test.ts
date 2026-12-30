import { describe, expect, it } from "vitest"
import { buildReport, DISCLAIMER, ReportInputError } from "../src"
import { CLAUDE, CODEX, input, MAYA, snapshot, summary, TINY_PNG } from "./fixture"
import { REVIEW_NOTES } from "./states"

const text = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<\/?strong[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

describe("buildReport", () => {
  const html = buildReport(input())

  it("is one complete HTML document", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true)
    expect(html.trimEnd().endsWith("</html>")).toBe(true)
  })

  it("says the verdict, then why it is trusted or not, before any number", () => {
    const verdict = html.indexOf('id="verdict"')
    const numbers = html.indexOf('id="key-results"')
    expect(verdict).toBeGreaterThan(0)
    expect(numbers).toBeGreaterThan(verdict)
    const before = text(html.slice(0, numbers))
    expect(before).toContain(summary.verdict.headline)
    // The quality is a word in the sentence, with the warning behind it, and the notes follow.
    expect(before).toContain(
      `${summary.verdict.detail} Trusted with caveats: 1 sharp edge left out.`,
    )
    for (const n of summary.verdict.notes) expect(before).toContain(n)
    expect(before).not.toContain("194.3")
  })

  it("names every person and agent who set up an item or ran a command", () => {
    for (const a of [MAYA, CLAUDE, CODEX]) expect(html).toContain(a.name)
    const setup = html.slice(html.indexOf('id="setup"'), html.indexOf('id="mesh"'))
    expect(setup).toContain("Set up by")
    // Agent rows carry the agent glyph and label.
    expect(setup).toMatch(/class="author agent"\s*><svg[^>]*aria-label="Agent"[\s\S]*?Claude/)
    expect(setup).toMatch(/class="author human"\s*><svg[^>]*aria-label="Person"[\s\S]*?Maya Chen/)
  })

  it("inlines every image and references nothing on the network", () => {
    expect(html.match(/<img src="data:image\/png;base64,/g)).toHaveLength(3)
    // An SVG namespace is a name, not a request; anything else with a scheme would be fetched.
    expect(html.replaceAll('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/url\(/)
    expect(html).not.toMatch(/<link\b|<script\b/)
  })

  it("explains singularities, shows the disclaimer and the study hash", () => {
    expect(text(html)).toContain("The sharp edge by the right hole in the base")
    for (const s of summary.singularities) expect(text(html)).toContain(`${s.why} ${s.advice}`)
    expect(text(html)).toContain(DISCLAIMER)
    expect(html).toContain(snapshot.file?.studyFileSha256 ?? "?")
    expect(html).toContain(snapshot.geometry?.sha256 ?? "?")
    expect(html).toContain("Loadpath 0.1.0")
  })

  it("names the tools behind the numbers in the appendix", () => {
    const tools = /<table class="tools"[\s\S]*?<\/table>/.exec(html)?.[0] ?? ""
    expect(text(tools)).toContain(
      "Loadpath 0.0.0 CalculiX 2.24 Linear solver PaStiX Gmsh 4.15.2 OpenCASCADE 8.0.2 Element type C3D10 Mesh size 2 mm",
    )
  })

  it("says with the verdict what changed since the last run on another toolchain", () => {
    const changed = buildReport(
      input({
        summary: {
          ...summary,
          run: {
            ...summary.run,
            change: {
              previous: { ...summary.run.toolchain, linearSolver: "spooles" },
              trustedPeak: 190,
              sameSetup: true,
            },
          },
        },
      }),
    )
    const verdict = text(changed.slice(0, changed.indexOf('id="results"')))
    expect(verdict).toContain(
      "Since the last run the toolchain changed (linear solver SPOOLES → PaStiX); the trusted peak moved from 190 MPa to",
    )
  })

  it("says with the verdict how it changed since the previous run on a changed part", () => {
    const record = {
      finishedAt: "2026-12-01T10:00:00.000Z",
      outcome: "holds",
      safetyFactor: 2.4,
      target: 2,
      displacement: 0.1,
      displacementLimit: null,
      weakest: "the left bolt hole",
      massKg: 0.182,
      trust: "green",
      part: { file: "bracket.step", sha256: "a" },
      setup: "s",
    } as const
    const diffText = "Safety factor 2.40 → 1.90 (target 2): now fails. Mass 182 g → 171 g."
    const changed = buildReport(
      input({
        summary: {
          ...summary,
          diff: {
            text: diffText,
            previous: record,
            current: { ...record, outcome: "fails", safetyFactor: 1.9, massKg: 0.171 },
            partChanged: true,
            outcomeChanged: true,
            weakestMoved: false,
          },
        },
      }),
    )
    const verdict = text(changed.slice(0, changed.indexOf('id="results"')))
    expect(verdict).toContain(`Since the previous run (the part changed): ${diffText}`)
  })

  it("lists each result next to its limit and leaves the judgment to the headline", () => {
    const t = text(html)
    expect(t).toContain(
      "Minimum factor of safety 1.42 against a target of 2, where the stress peaks.",
    )
    expect(t).toContain(
      "Maximum displacement 0.181 mm of a 0.5 mm limit, at the top of the upright.",
    )
    expect(t).not.toMatch(/Below target|Within limit|Over limit|Meets target/)
    expect(t).toMatch(/Bolt holes 0\.4 −0\.2 500\.1 500\.1/)
  })

  it("marks an untrusted peak instead of presenting it as a result", () => {
    const untrusted = buildReport(
      input({
        summary: {
          ...summary,
          peaks: { ...summary.peaks, vonMises: { ...summary.peaks.vonMises, trusted: false } },
        },
      }),
    )
    expect(text(untrusted)).toContain("Approximate: it did not converge on refinement.")
  })

  it("shows no peak numbers or result images when the run was refused", () => {
    const refused = buildReport(
      input({
        summary: {
          ...summary,
          status: "refused",
          verdict: {
            outcome: "refused",
            headline: "No result: the part can move freely.",
            detail: "Add a fixture.",
            pass: null,
            motion: null,
            missed: [],
            notes: [],
          },
          quality: {
            badge: "red",
            checks: [{ id: "rigidBody", status: "fail", message: "Free to translate along X." }],
          },
        },
      }),
    )
    expect(refused).not.toContain("194.3")
    expect(refused).not.toContain("1.42")
    expect(refused.match(/<img /g)).toHaveLength(1) // setup only
    expect(text(refused)).toContain("No numbers are reported")
  })

  it("escapes text written by authors", () => {
    const evil = { kind: "agent" as const, name: '<script>alert("x")</script>' }
    const out = buildReport(
      input({
        snapshot: {
          ...snapshot,
          supports: [
            {
              ...(snapshot.supports[0] ?? {
                id: "s",
                name: "s",
                type: "t",
                description: "d",
                suppressed: false,
              }),
              createdBy: evil,
            },
          ],
        },
      }),
    )
    expect(out).not.toContain("<script>")
    expect(out).toContain("&lt;script&gt;")
  })

  it("rejects images that are not PNG and is deterministic", () => {
    expect(() => buildReport(input({ images: { vonMises: new Uint8Array([1, 2, 3]) } }))).toThrow(
      ReportInputError,
    )
    expect(buildReport(input())).toBe(html)
    expect(buildReport(input({ images: { vonMises: TINY_PNG } }))).not.toBe(html)
  })
})

describe("review notes", () => {
  it("lists the open notes, each placed in words, and leaves resolved ones out", () => {
    const page = text(buildReport(input({ notes: REVIEW_NOTES })))
    expect(page).toContain("Review notes")
    expect(page).toContain(
      "The hole near the middle of the base, moved from the right hole in the base",
    )
    expect(page).toContain("Claude: 2.1 diameters: enough for a static load.")
    expect(page).toContain("The slot in the wall, no longer on the part")
    expect(page).toContain("on results that are out of date")
    expect(page).not.toContain("Resolved already")
    expect(page).not.toMatch(/\bf\d+\b/)
  })

  it("has no section when no note is open", () => {
    expect(text(buildReport(input()))).not.toContain("Review notes")
  })
})
