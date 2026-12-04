# Layout check

Replays the browser demo's user actions in a headless Chrome and fails when something the user is about to click moves under the pointer, or when an action shifts the layout. It turns the December 2026 layout-shift audit into a regression check.

## Run it

The dev server must already be running; the check neither starts nor stops one.

```bash
pnpm --filter @loadpath/web layout-check                                  # 1440x900, http://127.0.0.1:5178/
pnpm --filter @loadpath/web layout-check -- --width 1024 --height 768
node apps/web/scripts/layout-check/run.ts --url http://127.0.0.1:5173/ --out /tmp/lc
```

| Option            | Default                                        |
| ----------------- | ---------------------------------------------- |
| `--url`           | `http://127.0.0.1:5178/`                       |
| `--width`         | `1440` (1024, 1280 and 1600 are checked too)   |
| `--height`        | `900`                                          |
| `--out`           | `<os temp dir>/loadpath-layout-check/<stamp>`  |
| `--settle`        | `900` ms after each action's last step         |
| `--agent-browser` | `$AGENT_BROWSER`, else `agent-browser` on PATH |

It needs [agent-browser](https://www.npmjs.com/package/agent-browser) 0.45 or later with its Chrome (`npm i -g agent-browser && agent-browser install`). Each run uses its own session, `layout-check-<pid>`, and closes it at the end; `--idle-timeout 3m` stops the session's browser if the run is killed first.

A run takes about 5 minutes. It exits 0 when every action passes, 1 when any fails (with a table of failures), 2 when the check could not run (server down, app did not render, agent-browser missing).

The output folder holds `summary.txt` (the tables), `actions.jsonl` (one line per action: verdict, every own control's first and worst box, CLS entries with their source nodes, region drift, moved elements) and `shots/NN-<action>.png` (the screen after each action).

## What it checks

Each action in `actions.ts` names its own controls: the one the user just used and the one they go for next (Run study when the last setup step completes, OK and Cancel when switching the material tab or the load type, the type list when switching fixture type, Fit view and Views when results arrive, the run percent during a run). `verdict.ts` fails the action when:

- an own control moves more than **4 px**: the largest distance any edge of its box travels from where it was first seen, sampled every animation frame and every 50 ms. Samples taken while the control or an ancestor runs a transform animation (panel entrance, press scale) are skipped; the settled positions still count.
- its **CLS** goes over **0.05**: the sum of every `layout-shift` entry inside the action, including entries right after input that web-vitals would drop, since in this app nearly every shift follows a click.
- an own control is never found, a step's target is missing or covered, or the action's `expect` is not on screen afterwards. A missing element fails the action; it never passes silently.

`no-hmr.js` stands in for Vite's HMR socket so other people's edits do not reload the page mid-run. `ls-observer.js` is the in-page recorder: it resolves locators (role and accessible name, simplified: listitems are named from their text) and samples the boxes.

Not covered: window resizing, focus loss, the scripted agent, first load and the gallery. Loading states are a different question; see the audit.

## Add an action

Append to `ACTIONS` in `actions.ts`, after the action that leaves the app in the state it starts from:

```ts
{
  name: "material: Custom tab",                       // unique: it names the screenshot
  own: [role("button", "OK"), role("button", "Cancel")], // at least one, by role and name
  steps: [click(role("tab", "Custom"))],
  expect: role("textbox", "Name"),                    // optional: must be on screen afterwards
},
```

Steps are `click`, `rightClick`, `fill`, `press` (`Mod` is Cmd on macOS, Ctrl elsewhere), `typeText`, `canvas` (a point on the 3D view as fractions of the canvas), `wait` and `waitFor`. Prefer `role(...)`; `text(...)` is for unlabelled text and `css(...)` only for controls with no accessible name. Run the check at 1440 and 1024 to see the selectors resolve.

The pass/fail logic is unit-tested in `apps/web/test/layout-check-verdict.test.ts`, which runs in `pnpm check`; the browser run does not. Type-check the scripts with `pnpm exec tsc -p apps/web/scripts/layout-check`.
