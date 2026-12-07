import { useShallow } from "zustand/react/shallow"
import { commandsOf } from "../../client/commands"
import { playAgentSession, type DemoHandle } from "../../client/mock/agent-demo"
import { canRun, commandById, type AppActions, type CommandId, type Ctx } from "../../lib/commands"
import type { ProblemFix } from "../../lib/problems"
import {
  LOCAL_AUTHOR,
  exec,
  getClient,
  pushToast,
  undoFrom,
  jobOf,
  useSession,
} from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { openViewMenu } from "../../state/view-menu"

/*
 * Binds the command registry (lib/commands) to the running app: the session, the UI store and the
 * shell's file picker and router. Components run commands through here.
 */

const app: { openFile: () => void; navigate: (to: "/" | "/report") => void } = {
  openFile: () => {},
  navigate: () => {},
}

/** The shell registers its file picker and router once, at startup (main.tsx). */
export const registerAppActions = (a: typeof app) => Object.assign(app, a)

/** Go to a page of the app, as the router does (an agent's report.show opens the report). */
export const navigateTo = (to: "/" | "/report") => app.navigate(to)

let demo: DemoHandle | null = null

/** Start the scripted agent session (mock only), resetting the study to just the part first. */
export async function startAgentDemo() {
  const client = getClient()
  if (!client?.capabilities.agentDemo) return
  demo?.stop()
  const snap = useSession.getState().snapshot
  const first = snap?.history[0]
  if (first !== undefined) await undoFrom(first.id)
  // The scripted session is about the bracket, whichever sample the app offers.
  await exec({ cmd: "study.sample", name: "l-bracket" }, { quiet: true })
  useUi.getState().resetResultView()
  demo = playAgentSession(client, (m) => pushToast({ tone: "error", message: m }))
}

const actions: AppActions = {
  openFile: () => app.openFile(),
  navigate: (to) => app.navigate(to),
  playAgentDemo: () => void startAgentDemo(),
  openViewMenu: () => openViewMenu(),
}
const toast = (message: string) => pushToast({ tone: "info", message })
const run: Ctx["exec"] = (command) => exec(command)
const typed: Ctx["run"] = commandsOf({ execute: run }, LOCAL_AUTHOR).run

export function commandContext(): Ctx {
  const s = useSession.getState()
  return {
    snap: s.snapshot,
    job: jobOf(s),
    ui: useUi.getState(),
    capabilities: useSession.getState().capabilities,
    exec: run,
    run: typed,
    toast,
    app: actions,
  }
}

export function runCommand(id: CommandId) {
  const cmd = commandById(id)
  const ctx = commandContext()
  if (canRun(cmd, ctx)) cmd.run(ctx)
}

/**
 * Subscribe a component to everything a command's disabled reason and active state can read, except
 * pointer hover state, which changes on every mouse move.
 */
export function useCommandContext(): Ctx {
  const snap = useSession((s) => s.snapshot)
  const job = useSession(useShallow(jobOf))
  const capabilities = useSession((s) => s.capabilities)
  const ui = useUi(
    useShallow((s) => {
      const { hoverFace: _h, preview: _p, ...rest } = s
      return rest
    }),
  ) as Ctx["ui"]
  return { snap, job, ui, capabilities, exec: run, run: typed, toast, app: actions }
}

/** Do what a problem's fix button says: run its command or open the item's editor. */
export function runFix(fix: ProblemFix) {
  if (fix.kind === "command") runCommand(fix.command)
  else useUi.getState().openEditor(fix.editor)
}
