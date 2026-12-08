# 012 — A finished run's results survive quit, relaunch and a restart to update

- **Status**: OPEN (issue note; not planned in detail yet)
- **Found**: integration pass of 2026-12-07, on 9958c2e plus the uncommitted working tree
- **Severity**: HIGH: a person loses a solved result, which can take minutes to hours to recompute, without being told

## Problem

A solved run's results live only in the running server: the summary in the session's state and the
fields as blobs (`packages/session-core/src/blobs.ts`). The study file (`*.loadpath.json`,
`packages/study/src/file.ts`) holds the setup and history, not the results. So after quit and
relaunch, or after a restart to update (`apps/desktop/src/updates/restart-tabs.ts` reopens each
tab's study file only), the study opens with no result and the verdict is gone.

Nothing warns first. The unsaved-changes question (`apps/desktop/src/unsaved.ts`,
`apps/desktop/src/updates/restart.ts`) asks only about setup changes, and the update line offers
Restart with no word that results will be dropped.

## Repro

1. Open the sample bracket, run it, wait for the verdict.
2. Save the study (so nothing is unsaved).
3. Quit and relaunch, or take an update with Restart.
4. The study reopens with no result: the verdict card and the result plots are empty, and the
   study asks to be run again. No prompt appeared before quitting or restarting.

## Proposed approach

1. Keep results next to the study, not inside it: `<study>.results/` holding the summary JSON (the
   contract's `ResultSummary`, encoded with its schema) and the field arrays as raw typed-array
   files, plus the mesh key and a hash of the study setup they came from. The study file stays
   small and diffable.
2. On open, decode it at the boundary with the contract schema. Load the results only when the
   setup hash matches. Otherwise show them as out of date (`STALE_CHANGED`), as after an edit,
   never as current.
3. Write it after each finished run, through a temp file and rename, as `keepTabs` does. An
   unsaved (untitled) study keeps its results in the app's own folder until it is saved.
4. Until 1 to 3 land, say it before it happens. The quit and restart questions name the studies
   whose results would be dropped ("Results of Bracket will need a new run"). One test: a
   solved, saved study still makes quit ask.
5. Tests at the boundary: run, save, reopen in a fresh workspace, and get the same summary and
   identical field bytes; edit the setup between, and the result reopens marked out of date.

Read `docs/RESULTS-METHOD.md` first: a reopened result must keep its trust state (trusted peaks,
singular spots, checks) exactly, or the verdict could say more than the run showed.
