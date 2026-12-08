# 009 — Probe and Section say why they can't work when no result is drawn

- **Status**: DONE
- **Commit**: 9958c2e plus the uncommitted working tree of 2026-12-07 (other agents were editing; line numbers are from the working tree)
- **Severity**: MEDIUM
- **Category**: Bugs & correctness (with Maintainability: `react-doctor/no-giant-component` and `no-high-complexity-react-function` at `components/viewport/Viewport.tsx:58`)
- **Rule**: Beyond the scan
- **Estimated scope**: 1 new lib module, `Viewport.tsx` (~6 lines), `lib/commands.tsx` (~12 lines), 1 new test file, 2 test stubs updated

## Problem

Whether the 3D view draws a result contour is decided in one place only, inside `Viewport`'s render:

    // apps/web/src/components/viewport/Viewport.tsx:104-122 — current
    const results = snap?.results ?? null
    // The result scene must belong to the snapshot's results (a new run's blobs may still load).
    const result =
      resultScene !== null && results?.skin?.positions === resultScene.key ? resultScene : null
    // An agent's proposal is drawn on the setup, so a waiting one shows the part, not a result.
    const proposal = pendingProposal(snap)
    // The mesh mesh.generate made: its quality plot in place of any result, or its
    // element edges before there is a result to draw them on.
    const meshScene = useSession((s) => s.mesh)
    const meshQuality = useUi((s) => s.meshQuality)
    const generated = snap?.mesh.generated ?? null
    const meshReady =
      meshScene !== null &&
      generated?.skin.positions === meshScene.key &&
      !editing &&
      proposal === null
    const showResult =
      !!(plot && results && result && !editing && proposal === null) && !(meshReady && meshQuality)

The commands that only work on a drawn result check something weaker, "the snapshot has results":

    // apps/web/src/lib/commands.tsx:97-102 — current
    const needResults = (c: Ctx) => (c.snap?.results ? null : "Run the study to see results.")
    const needVolume = (c: Ctx) =>
      needResults(c) ??
      (c.snap?.results?.volume
        ? null
        : "This run has no volume field to fill a cut face. Run the study again.")

    // apps/web/src/lib/commands.tsx:600-610 — current
      id: "results.probe",
      …
      disabledReason: needResults,
      active: (c) => c.ui.mode.kind === "probing",
      run: (c) => c.ui.toggleProbing(),

So with results present but the contour not drawn (the tree's **Hide** on the plot row, an agent's `view.set { plot: null }`, an agent proposal waiting, or the mesh quality plot on), **Probe** turns on a crosshair whose clicks do nothing (`PartMesh.tsx:262` needs a `field`), and **Section**, **Section through weakest spot** and **Section in face plane** set a clip that is not drawn (`Viewport.tsx:304` and `:468` need `showResult`). The buttons look enabled and nothing happens, with no reason given. Every other disabled command in the app says why (`CommandSpec.disabledReason`).

Why it was possible: the decision is an expression in a 489-line render function (`no-giant-component`, cyclomatic complexity 104), so nothing else can call it and no test covers it.

## Target

A pure function names why a result is not drawn, or null. `Viewport` and the commands both use it.

    // apps/web/src/lib/result-shown.ts — new
    import type { Plot } from "../state/ui-store"

    /** Why the 3D view is not drawing the result contour, or null when it is. */
    export type ResultHidden = "no-results" | "plot-hidden" | "proposal" | "mesh-quality"

    /**
     * The one reading of whether the result contour is drawn (Viewport) and so whether a tool
     * that reads it (probe, section) can work. `editing` is not an input: Probe leaves the editor,
     * and a section waits for it to close.
     */
    export function resultHidden(v: {
      readonly results: boolean
      readonly plot: Plot | null
      readonly proposal: boolean
      readonly meshQuality: boolean
    }): ResultHidden | null {
      if (!v.results) return "no-results"
      if (v.proposal) return "proposal"
      if (v.meshQuality) return "mesh-quality"
      if (v.plot === null) return "plot-hidden"
      return null
    }

    /** What a disabled result tool says, per reason. */
    export const RESULT_HIDDEN_REASON: Readonly<Record<ResultHidden, string>> = {
      "no-results": "Run the study to see results.",
      proposal: "Answer the agent's proposal first.",
      "mesh-quality": "Hide the mesh quality plot first.",
      "plot-hidden": "Show a result plot first.",
    }

`Viewport.tsx` keeps its exact behaviour (the editing and scene-loaded conditions stay where they are):

    // target, replacing Viewport.tsx:120-121
    const showResult =
      !editing &&
      result !== null &&
      resultHidden({
        results: results !== null,
        plot,
        proposal: proposal !== null,
        meshQuality: meshReady && meshQuality,
      }) === null

This is equivalent to the current expression: `meshReady` already requires `!editing && proposal === null`.

`lib/commands.tsx`:

    // target, replacing commands.tsx:97-102
    const needResults = (c: Ctx) => (c.snap?.results ? null : "Run the study to see results.")
    /** A tool that reads the drawn contour (probe, section) needs it on screen. */
    const needShown = (c: Ctx) => {
      const hidden = resultHidden({
        results: (c.snap?.results ?? null) !== null,
        plot: c.ui.plot,
        proposal: pendingProposal(c.snap) !== null,
        meshQuality: c.ui.meshQuality && (c.snap?.mesh.generated ?? null) !== null,
      })
      return hidden === null ? null : RESULT_HIDDEN_REASON[hidden]
    }
    const needVolume = (c: Ctx) =>
      needShown(c) ??
      (c.snap?.results?.volume
        ? null
        : "This run has no volume field to fill a cut face. Run the study again.")

and `results.probe` uses `disabledReason: needShown`. `needVolume` is used by `results.section`, `results.sectionWeakest` and `results.sectionFace`, so all three follow. Every other `needResults` user (the plot pickers, which _show_ a plot) stays as it is.

## Repo conventions to follow

- Pure decisions live in `lib/` and are tested in `apps/web/test/` (exemplar: `lib/viewport-phase.ts` and `test/viewport-phase.test.ts`, the same "what the view shows" family).
- Disabled reasons are one plain sentence that says what to do (`lib/commands.tsx`, `needResults`). No command ids in UI text (`test/design-rules.test.ts`).
- `eqeqeq` is an error in `.oxlintrc.json`: compare with `!==`, never `!= null`.
- Command tests build a `Ctx` from `stubCtx` plus a partial `ui` cast (`test/commands.test.ts:110-140`).

## Steps

1. Create `apps/web/test/result-shown.test.ts`:
   - `resultHidden` returns each reason: no results → `"no-results"` (even with a plot); proposal → `"proposal"`; mesh quality → `"mesh-quality"`; plot null → `"plot-hidden"`; results + plot + nothing else → `null`.
   - Commands: using `ranBracket()` (copy it from `test/commands.test.ts:86-107`) and `stubCtx`, with `ui = { plot: null, meshQuality: false, mode: { kind: "idle" }, selection: [] }` cast as in the existing tests: `commandById("results.probe").disabledReason?.(ctx)` is `"Show a result plot first."` and `canRun(commandById("results.section"), ctx)` is false; with `plot: "vonMises"` both can run.
   - Every value of `RESULT_HIDDEN_REASON` ends with a full stop and contains no `.` inside a word (no command ids).
2. Run `pnpm --filter @loadpath/web exec vitest run test/result-shown.test.ts`; it fails (no module).
3. Create `apps/web/src/lib/result-shown.ts` exactly as in Target.
4. In `Viewport.tsx`, import `resultHidden` from `../../lib/result-shown` and replace lines 120-121 with the target `showResult`.
5. In `lib/commands.tsx`, import `RESULT_HIDDEN_REASON, resultHidden` from `./result-shown`, replace lines 97-102 with the target, and change `results.probe`'s `disabledReason` (line 607) to `needShown`.
6. Update the two existing stubs in `test/commands.test.ts` so their result is drawn: line 115 `{ sectionThrough: …, plot: "vonMises", meshQuality: false }`, line 131 `{ selection, setClip: …, plot: "vonMises", meshQuality: false }`.
7. Run `test/result-shown.test.ts`, `test/commands.test.ts`, `test/agent-parity.test.ts`, `test/viewport-phase.test.ts`, then `pnpm check`.

## Boundaries

- Do NOT change what the view draws: `showResult` must stay equivalent (step 4).
- Do NOT change the plot pickers' or any other command's `disabledReason`.
- Do NOT make the section commands show a plot themselves; disabling with a reason is the whole change.
- Do NOT split `Viewport.tsx` further in this plan.
- STOP if lines 104-122 of `Viewport.tsx` or 97-102 of `lib/commands.tsx` differ from the excerpts.

## Verification

- **Mechanical**: step 7's tests and `pnpm check` pass; `npx react-doctor@latest --scope changed` shows no new diagnostic and the score does not drop.
- **Behavior check** (`/?mock=1`, open the sample, add a fixture and a load, Run): with the stress plot showing, Probe and Section work as before. Click the plot row's **Hide** in the tree: Probe and Section are disabled and their tooltip (and the palette's reason line) says "Show a result plot first." Turn on **Mesh quality** from the mesh row: they say "Hide the mesh quality plot first." Show the stress plot again: both work.
- **Done when**: tests pass, behaviour as above, and the contour, legend and section look the same as before in every state.
