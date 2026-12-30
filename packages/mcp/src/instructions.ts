import { workingHeadless } from "@loadpath/text"
import type { Backend, HeadlessBackend } from "./backend.ts"
import { CORE_RULES } from "./rules.ts"

/**
 * What every MCP client is told at initialize: a short playbook an agent reads cold. Version
 * quirks and worked examples belong in the skill reference, not here. A test checks that every
 * tool named here is listed in that session.
 */
const playbook = (
  start: string,
): string => `Loadpath is a structural analysis app (FEA: static stress, natural frequencies, linear buckling). These tools drive one study: a part (STEP), its material, supports, loads and pass/fail criteria, and the verdict. Internal units are mm, N and MPa.

Start: for anything beyond a quick question, read skill_reference once (selectors, units, worked examples, traps). ${start}

1. geometry_import the STEP file, then find the faces the user means with geometry_query: holes by diameter and axis {"target": {"query": {"kind": "hole", "normal": "+Z"}}}, faces by normal and position {"target": {"query": {"kind": "plane", "normal": "+Z", "near": [x, y, z], "count": 1}}}. face.top is the topmost planar face of the part, not always what a person calls the top.
2. study_apply the whole setup in one call (all-or-nothing). Name faces you reuse with selection.name and target the name ("holes.mount[*]" means every member). Every value needs a unit: "500 N", "5 kg" (its weight), "2 MPa", "0.5 mm". Set criteria with study.set so the verdict answers the user's question. Read what each target resolved to; the reply ends with the pre-solve check, which must show no errors.
3. study_run. A reply starting "still running:" is not a failure: call results_summary to wait; never start the run twice.
4. Read the first line (PASS/FAIL and the quality badge) and every quality check that is not pass. A singularity is a stress that keeps rising as the mesh is refined, at a sharp inside corner or the edge of a support or load: it is left out of the peaks because it is not a real value; suggest a fillet, or a pinned support for a bolt. Printed materials are weaker across layers: say the result is optimistic.
5. ${CORE_RULES.join(" ")} Every error ends with a Fix: line; do what it says. AgentsPaused means the user paused you in the app: stop and ask them, do not retry. Retry only when error.retry is safe (the line Retry: safe); after-fix means do the Fix first, never means ask the user.`

type InstructedBackend =
  Pick<Extract<Backend, { mode: "bridged" }>, "mode"> | Pick<HeadlessBackend, "mode" | "headless">

/**
 * The playbook for a session: it names only the tools that session lists (the tab tool is listed
 * only when bridged to the app).
 */
export const instructionsFor = (backend: InstructedBackend): string =>
  playbook(
    backend.mode === "bridged"
      ? "Call study_snapshot first: the user may already have set things up. Each app tab is its own study; the tabs tool lists, opens and switches them."
      : `This session has one study and no app. ${workingHeadless(backend.headless)}`,
  )
