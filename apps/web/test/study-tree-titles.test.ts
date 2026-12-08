import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { plotName } from "@loadpath/viewport"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { StudyTree } from "../src/components/tree/StudyTree"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"

const settle = () => new Promise((r) => setTimeout(r, 5))

/** Every row's hover text, as the study tree shows it for a solved study with a material. */
async function titles(): Promise<{ readonly material: string; readonly titles: string[] }> {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  attachClient(c)
  await refresh()
  for (const cmd of [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    { cmd: "study.run" },
  ] as const)
    expect((await exec(cmd)).ok).toBe(true)
  for (let i = 0; i < 40 && !useSession.getState().snapshot?.results; i++) {
    await settle()
    await refresh()
  }
  Object.assign(useSession.getInitialState(), useSession.getState())
  Object.assign(useUi.getInitialState(), useUi.getState())
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(StudyTree)))
  c.close()
  return {
    material: useSession.getState().snapshot?.material?.name ?? "",
    titles: [...html.matchAll(/role="treeitem"[^>]*?title="([^"]*)"/g)].map((m) =>
      (m[1] ?? "").replace(/&amp;/g, "&"),
    ),
  }
}

afterEach(() => attachClient(new MockSessionClient()))

// The live tree's hover text: "l-bracket.step (Aluminum 6061-T6) (Aluminum 6061-T6)" and
// "Stress1 (von Mises) (von Mises)". A row's hover text says each thing once.
describe("study tree hover text", () => {
  it("says each detail once on every row", async () => {
    const all = (await titles()).titles
    expect(all.length).toBeGreaterThan(3)
    for (const t of all) expect(t).not.toMatch(/\(([^()]+)\)[^]*\(\1\)/)
  })

  it("names the part's material once and a result by its plot name", async () => {
    const { material, titles: all } = await titles()
    expect(material).not.toBe("")
    const part = all.find((t) => t.startsWith("l-bracket.step"))
    expect(part?.split(material).length, part).toBe(2)
    expect(all).toContain(plotName("vonMises"))
  })
})
