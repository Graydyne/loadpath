# 008 — Play back one agent batch at a time, and let a person's input always end it

- **Status**: DONE
- **Commit**: 9958c2e plus the uncommitted working tree of 2026-12-07 (other agents were editing; line numbers are from the working tree)
- **Severity**: HIGH
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: `state/session-store.ts` (~30 lines), `test/session-store.test.ts` (1 test), `test/state-module-vars.test.ts` (1 line removed)

## Problem

An agent's commands that arrive together are played back step by step, 400 ms apart (`PLAYBACK_STEP_MS`, `lib/agent-playback.ts:22`). The timers live in a module variable that every batch overwrites, and that the _old_ batch's last timer clears:

    // apps/web/src/state/session-store.ts:392 — current
    let playbackTimers: ReturnType<typeof setTimeout>[] = []

    // apps/web/src/state/session-store.ts:400-407 — current
    export function personActed() {
      lastPersonInput = Date.now()
      if (playbackTimers.length === 0) return
      for (const t of playbackTimers) clearTimeout(t)
      playbackTimers = []
      useSession.setState({ hiddenRows: new Set() })
    }

    // apps/web/src/state/session-store.ts:428-448 — current (inside flushBatch)
    const last = plan.steps.at(-1)
    if (plan.steps.length < 2 || instantPlayback()) {
      if (last) act(last)
      return
    }
    useSession.setState({ hiddenRows: plan.hidden })
    playbackTimers = plan.steps.map((step, i) =>
      setTimeout(() => {
        act(step)
        if (step.reveal !== null)
          useSession.setState((st) => {
            const hiddenRows = new Set(st.hiddenRows)
            hiddenRows.delete(step.reveal ?? "")
            return { hiddenRows }
          })
        if (i === plan.steps.length - 1) {
          playbackTimers = []
          settleWorking()
        }
      }, i * PLAYBACK_STEP_MS),
    )

When an agent's second batch arrives while the first is still playing (an agent makes its next tool call within a couple of seconds, which is normal):

1. Batch A's timers are never cleared. Its remaining steps keep firing, so the agent cursor jumps back to A's faces between B's steps.
2. A's last timer runs `playbackTimers = []`, dropping the only reference to B's timers.
3. From then on `personActed()` returns early (`playbackTimers.length === 0`). A click or key press no longer ends the playback: B's rows stay hidden and keep appearing after the person acted. That breaks the rule the code states, "A person's input ends any playback: what they act on must be the real study" (`session-store.ts:400`), and the tree the person clicks is not the study.
4. `settleWorking` reads `playing: playbackTimers.length > 0`, so the working pill can drop while B still plays.

Why it was possible: playback state is a loose module variable with two writers (`flushBatch`, its own last timer) and one reader that trusts it. `test/state-module-vars.test.ts` already names this class ("State belongs in the store as a union with one reducer … This list may only shrink") and lists `playbackTimers` as known debt.

## Target

The batch playing now is a field of the session store, `playback`, owned by two functions. Starting a batch stops any earlier one first. A step only acts if its batch is still the one playing, so a stale timer can never act even if it was missed.

    // target: apps/web/src/state/session-store.ts

    /** An agent batch playing back now (lib/agent-playback): its step timers. */
    interface PlaybackRun {
      readonly timers: readonly ReturnType<typeof setTimeout>[]
    }

    // in SessionState, after hiddenRows:
      /** The agent batch playing back now, step by step; null when none is. */
      playback: PlaybackRun | null

    // in the create() initial state:
      playback: null,

    /** End the playback now: its remaining steps never run and every row it hid shows. */
    function stopPlayback() {
      const p = useSession.getState().playback
      if (p === null) return
      for (const t of p.timers) clearTimeout(t)
      useSession.setState({ playback: null, hiddenRows: new Set() })
    }

    export function personActed() {
      lastPersonInput = Date.now()
      stopPlayback()
    }

    // settleWorking:
        playing: s.playback !== null,

    // flushBatch, from `const last = plan.steps.at(-1)` to the end of the function:
      const last = plan.steps.at(-1)
      // One playback at a time: a new batch ends the one before it (its rows show at once).
      stopPlayback()
      if (plan.steps.length < 2 || instantPlayback()) {
        if (last) act(last)
        return
      }
      const timers: ReturnType<typeof setTimeout>[] = []
      const run: PlaybackRun = { timers }
      plan.steps.forEach((step, i) =>
        timers.push(
          setTimeout(() => {
            // A batch that was stopped or replaced does nothing more.
            if (useSession.getState().playback !== run) return
            act(step)
            if (step.reveal !== null)
              useSession.setState((st) => {
                const hiddenRows = new Set(st.hiddenRows)
                hiddenRows.delete(step.reveal ?? "")
                return { hiddenRows }
              })
            if (i === plan.steps.length - 1) {
              useSession.setState({ playback: null })
              settleWorking()
            }
          }, i * PLAYBACK_STEP_MS),
        ),
      )
      useSession.setState({ hiddenRows: plan.hidden, playback: run })

    // attachClient, first line of the function body (before `client?.close()`):
      stopPlayback()

Delete the `let playbackTimers …` line (392).

## Repo conventions to follow

- Session state lives in the store with explicit writers; exemplars `state/run.ts` (`reduceRun`) and `state/scene-load.ts`.
- `test/state-module-vars.test.ts` must shrink: remove `"session-store.ts: playbackTimers",` from `KNOWN` (the test fails if a removed variable stays listed).
- Store tests drive `MockSessionClient` with real timers and `vi.waitFor`, as in `test/session-store.test.ts:171-183` ("shows the whole batch at once when the person acts").
- `test/no-spread-push.test.ts` forbids `push(...spread)`; the target pushes single values.

## Steps

1. In `apps/web/test/session-store.test.ts`, after the test at line 171, add the failing test:

       it("ends the newer batch's playback when the person acts during an overlap", async () => {
         const c = await attachMock()
         await exec({ cmd: "geometry.import", path: "l-bracket.step" })
         // Batch A: two steps (0 ms and 400 ms).
         void c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
         void c.execute(
           { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
           claude,
         )
         await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0))
         // Batch B arrives while A plays: four steps, 0 to 1200 ms after it lands.
         for (const value of ["100 N", "200 N", "300 N", "400 N"])
           void c.execute(
             { cmd: "load.add", kind: "force", target: "hole3", value, direction: "-Z" },
             claude,
           )
         await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(2))
         // Let A's last step (400 ms) fire; B still has rows to reveal.
         await new Promise((r) => setTimeout(r, 500))
         expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0)
         personActed()
         expect(useSession.getState().hiddenRows.size).toBe(0)
         const seq = useSession.getState().agentFocus?.seq
         await new Promise((r) => setTimeout(r, 1000))
         // Nothing played after the person acted.
         expect(useSession.getState().agentFocus?.seq).toBe(seq)
       }, 10_000)

2. Run `pnpm --filter @loadpath/web exec vitest run test/session-store.test.ts` and confirm the new test fails on `toBe(0)`. If the overlap does not happen on this machine (both batches flushed together), raise B to six commands rather than changing the timings.
3. Make the `session-store.ts` edits in Target, in this order: the interface and the `playback` field with its initial value; `stopPlayback`; `personActed`; `settleWorking`; `flushBatch`; `attachClient`; delete `let playbackTimers`.
4. Remove `"session-store.ts: playbackTimers",` from `KNOWN` in `apps/web/test/state-module-vars.test.ts`.
5. Run `test/session-store.test.ts`, `test/state-module-vars.test.ts`, `test/agent-playback.test.ts`, `test/agent-working.test.ts`, then `pnpm check`.

## Boundaries

- Do NOT change `planPlayback`, `PLAYBACK_STEP_MS`, `BATCH_GATHER_MS` or what a step does (`act`).
- Do NOT move the other module variables (`batch`, `batchTimer`, …) in this change.
- Do NOT add dependencies.
- STOP if `flushBatch` or `personActed` no longer match the excerpts; report the drift.

## Verification

- **Mechanical**: the tests in step 5 pass; `pnpm check` is green; `npx react-doctor@latest --scope changed` does not lower the score.
- **Behavior check**: run the app with the agent demo (`/?mock=1&demo=agent`, or the title bar's demo control). While the tree is filling in row by row, click anywhere in the app: every remaining row appears at once and the agent cursor stops moving to new faces. Reload and let the demo run untouched: rows still arrive one at a time and the working pill stays on until the last one.
- **Done when**: the new test fails before and passes after, the module-variable list shrank by one, and the demo behaves as above.
