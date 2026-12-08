# Results are lost on quit, relaunch or a restart to update

A solved run's results live only in the running server: the summary in the session's state and
the result fields as blobs (`packages/session-core/src/blobs.ts`). The study file
(`*.loadpath.json`, `packages/study/src/file.ts`) holds the setup and history, not the results. So
after you quit and relaunch, or after a restart to update (`apps/desktop/src/updates/restart-tabs.ts`
reopens each tab's study file only), the study opens with no result and the verdict is gone. A
result can take minutes to hours to compute again.

Nothing warns you first. The unsaved-changes question (`apps/desktop/src/unsaved.ts`,
`apps/desktop/src/updates/restart.ts`) asks only about setup changes, and the update prompt offers
Restart without saying that results will be dropped.

## Steps to reproduce

1. Open the sample bracket, run it and wait for the verdict.
2. Save the study, so nothing is unsaved.
3. Quit and relaunch, or take an update with Restart.
4. The study reopens with no result: the verdict card and result plots are empty, and the study
   asks to be run again. No prompt appeared before quitting or restarting.

## Proposed approach

1. Keep results next to the study, not inside it: a `<study>.results/` folder holding the summary
   JSON (the contract's `ResultSummary`, encoded with its schema) and the field arrays as raw
   typed-array files, plus the mesh key and a hash of the study setup they came from. The study
   file stays small and diffable.
2. On open, decode the folder at the boundary with the contract schema. Load the results only
   when the setup hash matches; otherwise show them as out of date (`STALE_CHANGED`), as after an
   edit, never as current.
3. Write the folder after each finished run, through a temp file and rename. An untitled study
   keeps its results in the app's own folder until it is saved.
4. Until 1 to 3 land, say it before it happens: the quit and restart questions name the studies
   whose results would be dropped ("Results of Bracket will need a new run"). Test: a solved,
   saved study still makes quit ask.
5. Tests at the boundary: run, save, reopen in a fresh workspace, and get the same summary and
   identical field bytes; change the setup in between, and the result reopens marked out of date.

Read `docs/RESULTS-METHOD.md` first. A reopened result must keep its trust state (trusted peaks,
singular spots, checks) exactly, or the verdict could say more than the run showed.
