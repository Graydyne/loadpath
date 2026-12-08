import { DEFAULT_SAMPLE, SAMPLE_NAMES, SAMPLES } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { sampleLabel, sampleMenu } from "../src/components/shell/command-menu"
import { COMMAND_SPECS, type Ctx } from "../src/lib/commands"

// The File menu offered "Sample L-bracket" after the default sample became the robot arm link.
// Open sample lists every bundled sample from contracts' SAMPLES, the default first, each by title.
const ctx = { snap: null, job: null } as unknown as Ctx

describe("File › Open sample", () => {
  const menu = sampleMenu(ctx)

  it("lists every sample, the default first, each named by its title", () => {
    expect(SAMPLE_NAMES[0]).toBe(DEFAULT_SAMPLE)
    expect(menu.submenu?.map((e) => e.label)).toEqual(SAMPLE_NAMES.map(sampleLabel))
    expect(menu.submenu?.map((e) => e.label)).toEqual(["Robot arm link", "L-bracket"])
    for (const name of SAMPLE_NAMES)
      expect(sampleLabel(name).toLowerCase()).toBe(SAMPLES[name].title.toLowerCase())
  })

  it("opens each sample by name through the session", () => {
    for (const name of SAMPLE_NAMES) {
      const sent: unknown[] = []
      const cmd = COMMAND_SPECS.find((c) => c.id === `geometry.sample.${name}`)
      cmd?.run({ ...ctx, exec: (c) => (sent.push(c), Promise.resolve({ ok: true })) } as Ctx)
      expect(sent, name).toEqual([{ cmd: "study.sample", name }])
    }
  })
})
