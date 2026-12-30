# Working on Loadpath as an agent

Read this before changing code. It applies to every coding agent (Claude Code, Codex, Cursor and others).

## Look up library APIs, don't recall them

Use Context7 (`resolve-library-id`, then `query-docs` with the version below) before writing or changing code that calls a library. Training data lags these versions, and several changed their APIs recently.

| Library                                      | Version                 | Used in                                                                     |
| -------------------------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| effect                                       | 4.1.7                   | server, session-core, contracts, CLI (see [docs/EFFECT.md](docs/EFFECT.md)) |
| react                                        | 19                      | web app                                                                     |
| @react-three/fiber, @react-three/drei, three | 9, 10, 0.187            | viewport                                                                    |
| @base-ui/react (via shadcn)                  | 1.9                     | web components (see [apps/web/COMPONENTS.md](apps/web/COMPONENTS.md))       |
| tailwindcss                                  | 4                       | web styles                                                                  |
| electron                                     | 45                      | desktop app                                                                 |
| vite, vitest                                 | 8, 5                    | build and tests                                                             |
| Gmsh Python API, CalculiX                    | as bundled in `.tools/` | mesher and solver                                                           |
| bun                                          | 1.4.2                   | package manager and script runner, not a runtime (see `packageManager`)     |

Take versions from the nearest `package.json` when they differ from this table.

## Rules that the checks don't catch

- Read the doc that owns the area first: [ARCHITECTURE](docs/ARCHITECTURE.md), [DESIGN](docs/DESIGN.md), [EFFECT](docs/EFFECT.md), [RESULTS-METHOD](docs/RESULTS-METHOD.md), [CLEAN-ROOM](docs/CLEAN-ROOM.md).
- Make invalid states unrepresentable with types, and validate at the boundary (contracts), not deep inside.
- Fix a bug test-first, then fix why it was possible: a type, a lint rule, a guard test.
- Test at module boundaries. Anything a person can click, an agent can do (`apps/web/test/agent-parity.test.ts`).
- Plain words in the UI and in replies, never face ids or absolute paths: a person gets a file's name; paths stay in agent JSON fields and logs (`packages/contracts/test/person-text.ts` guards snapshots).
- MCP tool descriptions stay within the budget in `packages/mcp/test/agent-interface.test.ts`: trim, never raise it.
- Clean-room: never copy code or artwork from other FEA or CAD products.
- Bun installs packages and runs scripts (`bun install`, `bun run <script>`, `bun run --cwd <package> <script>`); Node runs the code. Always say `bun run test` and `bun run build`: without `run`, Bun starts its own test runner and bundler. No `Bun.*` APIs, `bun:` imports, Bun shebangs or `--bun` anywhere.
- A dependency two packages share has its version once, in the root `package.json` `workspaces.catalog`; the packages say `"catalog:"`. Install a version only once it is 3 days old (`bunfig.toml` `minimumReleaseAge`); don't add excludes to get round it. `test/package-manager.test.ts` checks all of this.

## Check the desktop app with agent-desktop

Drive the built app the way an agent would, through the accessibility tree, with [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) (run `agent-desktop skills get desktop` and `agent-desktop skills get platform` once first).

- Run your own instance (`LOADPATH_USER_DATA` and `LOADPATH_STUDY_DIR` in a scratch folder), never the person's app, and always with `--test-copy=<port>`: it keeps off port 7878 and off the screen. Only when you must look at the window, `--test-copy=<port>,shown`, which marks it as a test copy. An unpackaged app is listed as `Electron`: find its window with `agent-desktop list-windows` and pass `--window-id`; a packaged one is `--app Loadpath`.
- `agent-desktop snapshot --app Loadpath -i` lists the controls with refs; `agent-desktop click <ref>` presses one. Every web button should offer Click. If one offers only RightClick, ScrollTo and SetFocus, that is a bug (`apps/desktop/src/accessibility.ts`), not a reason to change how you click.
- `agent-desktop screenshot --app Loadpath <path>` writes into the session scratchpad. Screenshots can hold private content: look, then delete them.
- Never use `--headed`: it moves the person's real pointer and takes focus.
- Never press a control that leads to an administrator or keychain prompt (such as installing into
  `/usr/local/bin`), and never touch such a prompt. Test those paths in code with a writable scratch
  folder. If one appears anyway, stop and tell the person: it is theirs to answer.

## Share the machine

Several agents and the person's own work run on one laptop. A frozen machine costs more than a slow
check.

- `bun run check` and `bun run bench` queue on one lock for the whole machine (`scripts/heavy.sh`), so
  only one runs at a time across every checkout and agent, in the order they arrived. Waiting in that
  queue is normal: it prints your place ("position 3 in queue") when you join and every few minutes
  as it moves. Don't cancel and restart a waiting job: you lose your place. Run any
  other heavy job the same way: `sh scripts/heavy.sh <command>` (`bench:sweep`, gallery, a desktop
  build).
- Cap what you start: `OMP_NUM_THREADS=4` for CalculiX, `--maxWorkers=4` for Vitest, and prefix heavy
  commands with `nice -n 10`. Run one heavy job at a time, never two in parallel from one agent.
- Run only the tests for what you touched while working; the full check once, at the end.
- Timing measurements need a quiet machine; say what the load was.
- Before you finish, stop every process you started (by its saved PID) and delete build output you no
  longer need: disk space is limited.

## Before you say you're done

Run `bun run check` (format, lint, typecheck, tests). When many agents share the tree, run the tests for what you touched first and the full check once at the end. Kill only processes you started, by the PID your own command printed or saved. Keep PID files, logs and screenshots in a folder only you use (named after your task), never a shared name like `dev.pid`: another agent can overwrite it, and you would kill their process.
