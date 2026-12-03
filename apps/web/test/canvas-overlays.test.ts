import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// drei's <Html> gives every label its own React root and unmounts it synchronously, which logs
// "Attempted to synchronously unmount a root while React was already rendering" on each canvas
// mount and once left the Max callout empty. Overlays over the canvas are plain DOM in the app's
// tree, moved from inside the canvas (Callouts.tsx CalloutProjector, AgentCursor.tsx).
const src = join(import.meta.dirname, "../src")
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [join(dir, d.name)] : [],
  )

describe("canvas overlays", () => {
  it("never use drei's Html", () => {
    const offenders = files(src).filter((f) =>
      /import\s*\{[^}]*\bHtml\b[^}]*\}\s*from\s*"@react-three\/drei"/.test(readFileSync(f, "utf8")),
    )
    expect(offenders).toEqual([])
  })

  // Reading matrixWorld in useFrame gets the previous render's matrix (identity on the first),
  // which once put the Max callout off the part. frame.ts projectToScreen refreshes it first.
  it("project to the screen only through projectToScreen", () => {
    const offenders = files(join(src, "components/viewport")).filter(
      (f) => !f.endsWith("frame.ts") && /\.project\(/.test(readFileSync(f, "utf8")),
    )
    expect(offenders).toEqual([])
  })
})
