# 010 — Load the section's volume through the store's scene slots

- **Status**: DONE
- **Commit**: 9958c2e plus the uncommitted working tree of 2026-12-07 (other agents were editing; line numbers are from the working tree)
- **Severity**: MEDIUM
- **Category**: Bugs & correctness (with Performance)
- **Rule**: Beyond the scan
- **Estimated scope**: `state/session-store.ts` (~25 lines), `components/viewport/SectionCap.tsx` (`useVolume` rewritten, ~20 lines), `Viewport.tsx` (2 lines), 1 new test

## Problem

Every scene the view draws (part, result, mesh, previous run) is loaded by the session store through one keyed mechanism, `wantScene` + `reduceSceneLoad` (`state/session-store.ts:238-308`, `state/scene-load.ts`): a load is keyed by its positions blob id, a snapshot that names the same key changes nothing, and a reply for a key no longer wanted is ignored. The section's volume is the one exception. It is loaded by a component hook keyed on an object:

    // apps/web/src/components/viewport/SectionCap.tsx:41-64 — current
    export function useVolume(ref: VolumeRef | null, wanted: boolean): VolumeLoad {
      const [loaded, setLoaded] = useState<
        { key: string; volume: VolumeScene } | { key: string; error: string } | null
      >(null)
      const key = ref?.positions ?? null
      useEffect(() => {
        const client = getClient()
        if (!wanted || ref === null || client === null || loaded?.key === ref.positions) return
        const abort = new AbortController()
        loadVolumeScene(client, ref, abort.signal).then(
          (volume) => setLoaded({ key: ref.positions, volume }),
          (e: unknown) => {
            if (abort.signal.aborted) return
            setLoaded({ key: ref.positions, error: e instanceof Error ? e.message : String(e) })
          },
        )
        return () => abort.abort()
      }, [ref, wanted, loaded])
      if (!wanted || key === null) return { state: "none" }
      if (loaded === null || loaded.key !== key) return { state: "loading" }
      return "volume" in loaded
        ? { state: "ready", volume: loaded.volume }
        : { state: "failed", error: loaded.error }
    }

    // apps/web/src/components/viewport/Viewport.tsx:166-167 — current
    const volumeRef = results?.volume ?? null
    const volume = useVolume(volumeRef, showResult && clip !== null)

Two consequences:

1. **A load restarts on every snapshot.** `ref` is `snapshot.results.volume`, and every refresh decodes a new snapshot, so the object is new even when the run is the same. React compares effect dependencies with `Object.is` and re-runs the effect, running the cleanup first (react.dev, `useEffect`: "Avoid using an object created during rendering as a dependency"). The cleanup aborts; the blob cache cancels a download once its last waiter aborts (`client/blob-cache.ts:66-73`, "the download itself is cancelled only when every caller waiting for it has given up"). So each agent command, note or run event during a section load throws away the unfinished blobs and starts them again. The volume is the largest download in the app (every node and C3D10 element of the run, 10 blobs); against a remote server (`?server=ws://…`) a busy agent can keep it on "loading" for a long time.
2. **Every `Viewport` render recomputes the callouts.** The hook returns a new object each call; `Viewport.tsx:219-249` lists `volume` in the `callouts` `useMemo` dependencies, so the memo never hits, and `CalloutProjector` gets a new array on every render (each snapshot, each keystroke in an open editor via the draft preview).

Why it was possible: two loading mechanisms for one job. The component one re-implemented keying, cancelling and error state, and keyed on identity instead of the blob id.

## Target

The volume is a fifth scene slot in the session store, wanted only while a section is drawn, exactly like `previous` (`wantPrevious`, `session-store.ts:310-315`, used by `CompareView.tsx:127-131`). The hook only reads the store.

    // target: apps/web/src/state/session-store.ts

    // imports: add `loadVolumeScene` and `type VolumeScene` to the "./scene-loader" import.

    // SessionState, after `previousLoad`:
      /** The solved volume a drawn section's cut face is filled from (wantVolume). */
      volume: VolumeScene | null
      /** Whether a section is drawn, so the volume is worth loading. */
      volumeWanted: boolean
      /** The volume's scene load. */
      volumeLoad: SceneLoad

    // initial state, and the reset in attachClient: volume: null, volumeWanted: false, volumeLoad: NO_LOAD
    // (attachClient keeps volumeWanted as it is: only the view decides it.)

    type LoadSlot = "geometryLoad" | "resultLoad" | "meshLoad" | "previousLoad" | "volumeLoad"

    // attachClient's abort loop: add "volumeLoad" to the slot list.

    // loadScenes, at the end:
      const vol = useSession.getState().volumeWanted ? (snap.results?.volume ?? null) : null
      wantScene(
        "volumeLoad",
        vol === null ? null : { key: vol.positions, fetch: (s) => loadVolumeScene(c, vol, s) },
        useSession.getState().volume,
        (volume) => useSession.setState({ volume }),
      )

    /** Load the run's volume while a section is drawn; drop it after. */
    export function wantVolume(on: boolean) {
      if (useSession.getState().volumeWanted === on) return
      useSession.setState({ volumeWanted: on })
      const snap = useSession.getState().snapshot
      if (client !== null && snap !== null) loadScenes(client, snap)
    }

    // target: apps/web/src/components/viewport/SectionCap.tsx (replaces useVolume)
    /** The volume a drawn section needs, loaded by the session store while `wanted`. */
    export function useVolume(ref: VolumeRef | null, wanted: boolean): VolumeLoad {
      useEffect(() => {
        wantVolume(wanted)
        return () => wantVolume(false)
      }, [wanted])
      const key = ref?.positions ?? null
      const volume = useSession((s) => (s.volume !== null && s.volume.key === key ? s.volume : null))
      const error = useSession((s) => loadError(s.volumeLoad, key))
      return useMemo((): VolumeLoad => {
        if (!wanted || key === null) return { state: "none" }
        if (volume !== null) return { state: "ready", volume }
        return error !== null ? { state: "failed", error } : { state: "loading" }
      }, [wanted, key, volume, error])
    }

`useMemo` here is correct and needed: the result feeds the `callouts` memo in `Viewport`. Every selector returns a stored reference or a string, so Zustand 5 does not see a new value on each call.

`Viewport.tsx` keeps calling `useVolume(volumeRef, showResult && clip !== null)`; no change there.

## Repo conventions to follow

- Scene loads go through `wantScene` and `SceneLoad`; exemplar `previous`/`previousWanted`/`previousLoad`/`wantPrevious` in `state/session-store.ts`, and its consumer `CompareView.tsx:127-131`.
- No new module-scope `let` in `src/state` (`test/state-module-vars.test.ts`).
- Store behaviour is tested through `attachClient` with a fake `SessionClient`, as in `test/session-store.test.ts:220-250` ("never replaces a snapshot with an older one that arrives late").

## Steps

1. Add a failing test to `apps/web/test/session-store.test.ts`: "loads a section's volume once, however many snapshots arrive meanwhile". Build a fake `SessionClient` like the one at lines 226-243, whose `snapshot()` returns the base mock snapshot with `results.volume` set to a `VolumeRef` whose blob ids are distinct strings, and whose `fetchBlob(id, dtype, signal)` counts calls per id and returns a promise that resolves only when the test releases it (a deferred per id, rejecting with `abortError()` from `../src/client/blob-cache` if `signal` aborts). Then: `attachClient(fake)`; `await refresh()`; `wantVolume(true)`; `await refresh()` three times; release every deferred; `await vi.waitFor(() => expect(useSession.getState().volume).not.toBeNull())`; expect the call count for the volume's positions id to be 1. Sizes: the fixture must pass `loadVolumeScene`'s `expectLength` checks (`state/scene-loader.ts:198-208`), so use `nodes: 4`, `elementCount: 1` and arrays of those lengths. A mock snapshot with results comes from running the sample as in `ranBracket()` (`test/commands.test.ts:86-107`).
2. The test fails to import `wantVolume`. That is the failing state.
3. Make the `session-store.ts` changes in Target.
4. Replace `useVolume` in `SectionCap.tsx` with the target; import `useMemo` (already imported), `useSession`, `wantVolume` from `../../state/session-store`, and `loadError` from `../../state/scene-load`. Remove the now-unused `getClient` and `loadVolumeScene` imports from `SectionCap.tsx`.
5. Run `test/session-store.test.ts`, `test/section-panel.test.ts`, `test/section-probe.test.ts`, `test/state-module-vars.test.ts`, then `pnpm check`.

## Boundaries

- Do NOT change `loadVolumeScene`, `VolumeScene`, `SectionCap`'s drawing or `SectionPanel`.
- Do NOT change how the other four slots behave.
- Do NOT add dependencies.
- STOP if `useVolume` or `loadScenes` differ from the excerpts.

## Verification

- **Mechanical**: step 5 passes; `pnpm check` is green; `npx react-doctor@latest --scope changed` does not lower the score.
- **Behavior check**: needs a real server, since the mock solves no volume (`test/commands.test.ts:100`). Run `loadpath serve --web`, open the printed link, open `examples/l-bracket.step`, set it up and run. Turn on Section: the panel says the cut face is loading, then the cut face fills. In DevTools Network, filter by the blob path: each volume blob is fetched once. Toggle Section off and on: no new fetch (cached). With Section on, add a probe and then run any setup-free command from the palette that refreshes the snapshot (for example rename the study): the probe label stays put and no volume blob is fetched again.
- **Done when**: the test passes, the section fills as before, and the network panel shows one fetch per volume blob while snapshots keep arriving.
