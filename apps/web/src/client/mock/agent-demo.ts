import type { Author, CommandJson, SessionEvent } from "@loadpath/contracts"
import type { SessionClient } from "../session-client"

export const CLAUDE: Author = { kind: "agent", name: "Claude" }

type Step = { wait: number; cmd?: CommandJson; until?: "run" }

/** The agent's last SolidCraft edit: thick enough, with a fillet, for the bracket to hold. */
export const AGENT_FINAL_PART = "solidcraft://l-bracket?t=7&fillet=5"

/**
 * A scripted agent session over the normal command path, so the UI shows exactly what it
 * would show for a real MCP agent: geometry queries (faces glow), naming, setup, run,
 * reading the verdict, then two SolidCraft iterations until the bracket holds.
 */
const SCRIPT: readonly Step[] = [
  { wait: 900, cmd: { cmd: "geometry.query", query: { kind: "hole" } } },
  {
    wait: 1500,
    cmd: { cmd: "geometry.query", query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
  },
  {
    wait: 1300,
    cmd: {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
    },
  },
  { wait: 800, cmd: { cmd: "material.assign", material: "al-6061-t6" } },
  {
    wait: 800,
    cmd: { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  },
  { wait: 1100, cmd: { cmd: "geometry.query", query: { kind: "hole", diameter: "6.5 mm" } } },
  {
    wait: 1300,
    cmd: {
      cmd: "load.add",
      kind: "force",
      target: "hole3",
      value: "1500 N",
      direction: "-Z",
      name: "Shelf load",
    },
  },
  { wait: 800, cmd: { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "3 mm" } },
  { wait: 700, cmd: { cmd: "study.check" } },
  { wait: 600, cmd: { cmd: "study.run" }, until: "run" },
  { wait: 900, cmd: { cmd: "results.summary" } },
  { wait: 2600, cmd: { cmd: "geometry.import", path: "solidcraft://l-bracket?t=5&fillet=3" } },
  { wait: 900, cmd: { cmd: "study.run" }, until: "run" },
  { wait: 900, cmd: { cmd: "results.summary" } },
  { wait: 2200, cmd: { cmd: "geometry.import", path: AGENT_FINAL_PART } },
  { wait: 900, cmd: { cmd: "study.run" }, until: "run" },
  { wait: 900, cmd: { cmd: "results.summary" } },
]

export interface DemoHandle {
  stop(): void
  readonly done: Promise<void>
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export function playAgentSession(
  client: SessionClient,
  onError?: (message: string) => void,
): DemoHandle {
  let stopped = false
  const runFinished = () =>
    new Promise<void>((resolve) => {
      const off = client.subscribe((e: SessionEvent) => {
        if (e.type === "run.finished" || e.type === "run.failed") {
          off()
          resolve()
        }
      })
    })
  const done = (async () => {
    for (const step of SCRIPT) {
      await sleep(step.wait)
      if (stopped) return
      if (!step.cmd) continue
      const finished = step.until === "run" ? runFinished() : null
      const res = await client.execute(step.cmd, CLAUDE)
      if (!res.ok) {
        onError?.(`${res.error.message} ${res.error.fix}`)
        return
      }
      if (finished) await finished
    }
  })()
  return {
    stop: () => {
      stopped = true
    },
    done,
  }
}
