import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { ResultsExported } from "@loadpath/contracts"
import { checkoutOf } from "@loadpath/tools"
import { beforeAll, describe, expect, it } from "vitest"
import { GIF_FRAMES } from "../src/export/index.ts"
import { launchChromium } from "../src/pdf.ts"
import { example, fail, newSession, ok, solve, valueOf } from "./helpers.ts"

/*
 * results.export end to end on the L-bracket: each file is read back the way its reader reads it.
 * The viewer opens from file:// in a headless Chromium with every non-file request blocked; the
 * VTU is checked against the VTK XML layout byte by byte and read by VTK itself; the GIF's blocks
 * are walked to count its frames and find its loop. Without a Chromium or VTK those cases skip.
 */

const REPO = join(import.meta.dirname, "..", "..", "..")
const PYTHON = join(checkoutOf(REPO).tools, "env", "bin", "python")
const hasVtk =
  existsSync(PYTHON) &&
  (() => {
    try {
      execFileSync(PYTHON, ["-c", "import vtk"], { stdio: "ignore" })
      return true
    } catch {
      return false
    }
  })()

const { chromium } = await import("playwright-core")
const hasChromium = await launchChromium(chromium).then(
  async (b) => {
    await b.close()
    return true
  },
  () => false,
)

const session = newSession()
let headline = ""
let peakVonMises = 0

beforeAll(async () => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  })
  const summary = await solve(session)
  headline = summary.verdict.headline
  peakVonMises = summary.peaks.vonMises.value ?? 0
})

const exported = async (command: Record<string, unknown>): Promise<ResultsExported> =>
  valueOf("results.export", await ok(session, { cmd: "results.export", ...command }))

describe("the HTML viewer", () => {
  let file: ResultsExported
  let html = ""
  beforeAll(async () => {
    file = await exported({ format: "viewer" })
    html = readFileSync(file.path, "utf8")
  })

  it("is named for the part and says what it holds", () => {
    expect(file.path.endsWith("l-bracket-results.html")).toBe(true)
    expect(file.bytes).toBe(readFileSync(file.path).byteLength)
    expect(file.note).toMatch(/3 plots/)
  })

  it("names no address on the network", () => {
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/\b(src|href)\s*=/)
  })

  it.skipIf(!hasChromium)(
    "opens from file:// offline and draws the part, legend and verdict",
    async () => {
      const browser = await launchChromium(chromium)
      try {
        const context = await browser.newContext({ viewport: { width: 1000, height: 700 } })
        const remote: string[] = []
        await context.route(
          (url) => url.protocol !== "file:",
          async (route) => {
            remote.push(route.request().url())
            await route.abort()
          },
        )
        const page = await context.newPage()
        const errors: string[] = []
        page.on("pageerror", (e) => errors.push(e.message))
        await page.goto(pathToFileURL(file.path).href)
        await page.waitForFunction(() => document.body.dataset["ready"] !== undefined)
        expect(await page.evaluate(() => document.body.dataset["ready"])).toBe("true")
        expect(errors).toEqual([])
        expect(remote).toEqual([])
        const text = await page.evaluate(() => document.body.innerText)
        expect(text).toContain(headline)
        expect(text).toMatch(/^(Trusted|Trusted with caveats|Not trusted)\.$/m)
        expect(text).toMatch(/von Mises/)
        expect(text).toMatch(/Max: /)
        // The part: pixels in the middle of the window that are not the background.
        const shot = (
          await page.screenshot({ clip: { x: 300, y: 200, width: 400, height: 300 } })
        ).toString("base64")
        const coloured = await page.evaluate(async (b64) => {
          const img = new Image()
          img.src = `data:image/png;base64,${b64}`
          await img.decode()
          const c = document.createElement("canvas")
          ;[c.width, c.height] = [img.width, img.height]
          const g = c.getContext("2d")
          if (g === null) return 0
          g.drawImage(img, 0, 0)
          const px = g.getImageData(0, 0, c.width, c.height).data
          let n = 0
          for (let i = 0; i < px.length; i += 4) {
            const [r, gr, b] = [px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]
            // The background is #2e3440; a stress colour is saturated.
            if (Math.max(r, gr, b) - Math.min(r, gr, b) > 60) n++
          }
          return n
        }, shot)
        expect(coloured).toBeGreaterThan(2000)
        // Switching plot changes the legend.
        const stress = await page.locator("#heading").innerText()
        await page.getByRole("button", { name: "Displacement" }).click()
        const moved = await page.locator("#heading").innerText()
        expect(moved).not.toBe(stress)
        expect(moved).toMatch(/\(mm\)/)
      } finally {
        await browser.close()
      }
    },
  )
})

/** A VTU's XML head (before the raw appended data) and the appended bytes after its "_". */
const splitVtu = (bytes: Buffer) => {
  const marker = bytes.indexOf('<AppendedData encoding="raw">')
  const underscore = bytes.indexOf("_", marker)
  return {
    xml: bytes.subarray(0, underscore).toString("utf8"),
    data: bytes.subarray(underscore + 1),
  }
}

describe("the VTU file", () => {
  let file: ResultsExported
  let bytes = Buffer.alloc(0)
  beforeAll(async () => {
    file = await exported({ format: "vtu", path: "bracket.vtu" })
    bytes = readFileSync(file.path)
  })

  it("lays out an UnstructuredGrid of quadratic tetrahedra as the VTK XML format does", () => {
    const { xml, data } = splitVtu(bytes)
    expect(xml).toMatch(
      /<VTKFile type="UnstructuredGrid" version="1.0" byte_order="LittleEndian" header_type="UInt64">/,
    )
    const piece = /<Piece NumberOfPoints="(\d+)" NumberOfCells="(\d+)">/.exec(xml)
    const points = Number(piece?.[1])
    const cells = Number(piece?.[2])
    expect(points).toBeGreaterThan(100)
    expect(cells).toBeGreaterThan(100)
    const arrays = [...xml.matchAll(/<DataArray ([^>]*)\/>/g)].map((m) => {
      const attr = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(m[1] ?? "")?.[1] ?? ""
      return {
        name: attr("Name"),
        type: attr("type"),
        components: Number(attr("NumberOfComponents") || "1"),
        offset: Number(attr("offset")),
      }
    })
    const width = { Float64: 8, Int64: 8, UInt8: 1 } as const
    const isWidthType = (type: string): type is keyof typeof width => Object.hasOwn(width, type)
    const block = (a: (typeof arrays)[number]) => {
      const size = Number(data.readBigUInt64LE(a.offset))
      return { size, at: a.offset + 8 }
    }
    // Every block starts where the last ended, and holds exactly its array.
    let expected = 0
    for (const a of arrays) {
      expect(a.offset).toBe(expected)
      const count = ["connectivity"].includes(a.name)
        ? cells * 10
        : ["offsets", "types"].includes(a.name)
          ? cells
          : points * a.components
      const { size } = block(a)
      if (!isWidthType(a.type)) throw new Error(`an array of ${a.type}`)
      expect(size).toBe(count * width[a.type])
      expected = a.offset + 8 + size
    }
    expect(data.subarray(expected).toString("utf8").trim()).toBe("</AppendedData>\n</VTKFile>")
    const named = (n: string) => arrays.find((a) => a.name === n)
    const offsets = named("offsets")
    const types = named("types")
    const connectivity = named("connectivity")
    if (offsets === undefined || types === undefined || connectivity === undefined)
      throw new Error("The Cells arrays are missing.")
    const o = block(offsets)
    expect(data.readBigInt64LE(o.at)).toBe(10n)
    expect(data.readBigInt64LE(o.at + (cells - 1) * 8)).toBe(BigInt(cells * 10))
    const t = block(types)
    expect(new Set(data.subarray(t.at, t.at + cells))).toEqual(new Set([24]))
    const c = block(connectivity)
    let max = 0n
    for (let i = 0; i < cells * 10; i++) {
      const v = data.readBigInt64LE(c.at + i * 8)
      if (v > max) max = v
    }
    expect(max).toBe(BigInt(points - 1))
    expect(arrays.map((a) => a.name)).toEqual(
      expect.arrayContaining([
        "von Mises (MPa)",
        "displacement (mm)",
        "principal stress (MPa)",
        "element von Mises (MPa)",
        "safety factor",
        "error estimate",
        "trusted",
      ]),
    )
  })

  it.skipIf(!hasVtk)("reads back in VTK with the solver's numbers", async () => {
    const script = `
import sys, json, vtk
r = vtk.vtkXMLUnstructuredGridReader()
r.SetFileName(sys.argv[1])
r.Update()
g = r.GetOutput()
pd = g.GetPointData()
types = set(g.GetCellType(i) for i in range(g.GetNumberOfCells()))
names = [pd.GetArrayName(i) for i in range(pd.GetNumberOfArrays())]
vm = pd.GetArray("von Mises (MPa)")
d = pd.GetArray("displacement (mm)")
# Corners 0-3 of every cell in VTK's order give a positive volume (right-handed).
def vol(i):
  c = g.GetCell(i)
  p = [c.GetPoints().GetPoint(k) for k in range(4)]
  a, b, cc = [[p[k][j] - p[0][j] for j in range(3)] for k in (1, 2, 3)]
  return (a[0]*(b[1]*cc[2]-b[2]*cc[1]) - a[1]*(b[0]*cc[2]-b[2]*cc[0]) + a[2]*(b[0]*cc[1]-b[1]*cc[0])) / 6
print(json.dumps({
  "points": g.GetNumberOfPoints(), "cells": g.GetNumberOfCells(), "types": sorted(types),
  "names": names, "vmMax": vm.GetRange()[1], "dComponents": d.GetNumberOfComponents(),
  "minVolume": min(vol(i) for i in range(g.GetNumberOfCells())),
}))
`
    const out = JSON.parse(execFileSync(PYTHON, ["-c", script, file.path], { encoding: "utf8" }))
    expect(out.types).toEqual([24])
    expect(out.names).toContain("principal stress (MPa)")
    expect(out.dComponents).toBe(3)
    // The summary's peak (trusted, averaged at nodes) is within the VTU's nodal values.
    expect(out.vmMax).toBeGreaterThanOrEqual(peakVonMises * 0.999)
    expect(out.minVolume).toBeGreaterThan(0)
  })
})

/** The GIF's frames and loop count, found by walking its blocks. */
const readGif = (b: Buffer) => {
  expect(b.subarray(0, 6).toString("latin1")).toBe("GIF89a")
  let at = 13
  const flags = b[10] ?? 0
  if (flags & 0x80) at += 3 * (1 << ((flags & 7) + 1))
  let frames = 0
  let loop: number | null = null
  const skipBlocks = () => {
    while ((b[at] ?? 0) !== 0) at += (b[at] ?? 0) + 1
    at += 1
  }
  for (;;) {
    const kind = b[at]
    if (kind === 0x3b) break
    if (kind === 0x21) {
      const label = b[at + 1]
      if (label === 0xff && b.subarray(at + 3, at + 14).toString("latin1") === "NETSCAPE2.0")
        loop = b.readUInt16LE(at + 16)
      at += 2
      skipBlocks()
    } else if (kind === 0x2c) {
      frames += 1
      const local = b[at + 9] ?? 0
      at += 10
      if (local & 0x80) at += 3 * (1 << ((local & 7) + 1))
      at += 1 // LZW minimum code size
      skipBlocks()
    } else throw new Error(`Unexpected GIF block ${kind} at ${at}`)
  }
  return { frames, loop, width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
}

describe("the GIF", () => {
  it("loops one deformation cycle in the frames it reports", async () => {
    const file = await exported({ format: "gif", field: "displacement" })
    expect(file.path.endsWith("l-bracket-results.gif")).toBe(true)
    expect(file.frames).toBe(GIF_FRAMES)
    const gif = readGif(readFileSync(file.path))
    expect(gif).toEqual({ frames: GIF_FRAMES, loop: 0, width: 640, height: 480 })
  })
})

describe("the path", () => {
  it("must name the format asked for", async () => {
    const error = await fail(session, { cmd: "results.export", format: "vtu", path: "out.html" })
    expect(error.code).toBe("InvalidCommand")
    expect(error.fix).toContain(".vtu")
  })
})
