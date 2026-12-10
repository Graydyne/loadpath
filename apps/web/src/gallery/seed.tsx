import { useEffect, useState, type ReactNode } from "react"
import { dismissToasts } from "@/lib/toast"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../client/mock/mock-session"
import { attachClient, refresh, useSession } from "../state/session-store"
import type { StudySnapshot } from "../protocol"

/**
 * Seeding for gallery entries. Every entry renders alone in its own document (an iframe of
 * /states?id=…), so an entry may set the global session and UI stores freely. `Seeded` runs an
 * async setup once, renders its children after it, and holds the page's "ready" flag until then,
 * so screenshots and rule checks never see a half-seeded state.
 */
let pending = 0
let waiters: (() => void)[] = []

export function whenSeeded(): Promise<void> {
  return pending === 0 ? Promise.resolve() : new Promise((r) => waiters.push(r))
}

function settle() {
  pending -= 1
  if (pending > 0) return
  const ws = waiters
  waiters = []
  for (const w of ws) w()
}

/** Hold the page's "ready" until `work` settles (a debounced request, an animation). */
export function holdReady(work: Promise<unknown>) {
  pending += 1
  void work.finally(() => requestAnimationFrame(settle))
}

/** Type into a React-controlled input as a person would: its value set, then an input event. */
export function typeInto(input: HTMLInputElement, text: string) {
  input.focus()
  // The prototype's setter, not the instance's: React tracks the value through the instance.
  Reflect.set(HTMLInputElement.prototype, "value", text, input)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

export function Seeded({
  setup,
  children,
}: {
  setup: () => Promise<void> | void
  children: ReactNode
}) {
  const [run] = useState(() => {
    pending += 1
    return Promise.resolve()
      .then(setup)
      .catch((e: unknown) => console.error("gallery seed failed:", e))
  })
  const [done, setDone] = useState(false)
  useEffect(() => {
    void run.then(() => {
      setDone(true)
      // Let the seeded children render before the page reports ready.
      requestAnimationFrame(settle)
    })
  }, [run])
  return done ? children : null
}

const YOU: Author = { kind: "human", name: "You" }

/** The sample bracket with a material, Fixed-1 and Force-1, ready to run. */
export const BRACKET_SETUP: readonly CommandJson[] = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
  },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

/**
 * A real mock session in the stores: `commands` applied (by `author`), optionally run, then the
 * snapshot patched (e.g. a failing summary or a stale reason the mock cannot produce).
 */
export async function mockStudy(
  opts: {
    commands?: readonly CommandJson[]
    author?: Author
    run?: boolean
    patch?: (s: StudySnapshot) => StudySnapshot
  } = {},
): Promise<MockSessionClient> {
  const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  attachClient(client)
  for (const c of opts.commands ?? BRACKET_SETUP) await client.execute(c, opts.author ?? YOU)
  if (opts.run) await client.execute({ cmd: "study.run" }, YOU)
  await refresh()
  // The run's "Study solved in 0 s" toast belongs to the run, not to the state shown.
  dismissToasts()
  const snap = useSession.getState().snapshot
  if (opts.patch && snap) useSession.setState({ snapshot: opts.patch(snap) })
  return client
}
