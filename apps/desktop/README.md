# @loadpath/desktop

The Electron shell. Main runs the core session in-process and serves it to the renderer (the
separately built `apps/web`) on a random loopback port with a per-launch token. The sandboxed
preload hands the renderer `window.loadpathDesktop` (contract: `apps/web/src/client/desktop-bridge.ts`).

```sh
bun run --cwd apps/web dev             # Vite on http://127.0.0.1:5178 (LOADPATH_WEB_URL overrides)
bun run --cwd apps/desktop dev         # bundle main + preload, open against Vite

bun run --cwd apps/web build
bun run --cwd apps/desktop start       # load apps/web/dist on app://loadpath/
node packaging/src/build.ts            # stage this machine's tools (minutes; once per lock change)
bun run --cwd apps/desktop dist        # this machine's installer in dist/ (dmg, nsis, or AppImage + deb)
```

`dist` builds the web app, main and preload and the notices, then packages this platform and arch
only (on a Mac, `--x64` or `--arm64` picks the arch: `packaging/MACOS.md`); it stops first if that
platform's tools are not staged. The afterPack hook refuses an app missing the web build, the
tools or the notices (`packaging/src/app-resources.ts`), or, on macOS, holding code for another
arch (`packaging/src/verify-arch.ts`).

## Release builds

Installers are built and checked by hand, one command per platform; no CI runs on its own:

```sh
sh scripts/heavy.sh node packaging/src/release.ts --platform osx-arm64 --verify  # --sign: dist:release
sh scripts/heavy.sh node packaging/src/release.ts --platform osx-64 --verify     # on Apple silicon too
sh scripts/heavy.sh node packaging/src/release-all.ts                            # osx-arm64, linux-64, win-64
```

It builds the PaStiX ccx where solvers.ts ships it and the one in `.tools/ccx-pastix` is missing
or stale, stages the tools, builds the installer into `packaging/out/installers/` (both Mac arches share
it, so the second build merges `latest-mac.yml`), runs the platform's checks and writes
`packaging/out/<platform>/report.json`: the version, commit, whether it is signed, each
artefact's sha256 and size, each check and the timings. It exits non-zero when anything failed,
including a check that could not run here; the report says why.

| Platform  | Built on                               | Checks (`--verify`)                                                                                                             |
| --------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| osx-arm64 | an Apple-silicon Mac                   | every Mach-O arm64; from the mounted DMG, the samples solved with the bundled tools and the window opened; signature (`--sign`) |
| osx-64    | an Apple-silicon Mac (or an Intel Mac) | the same, x86_64; on Apple silicon the run checks need Rosetta 2, and a real Intel Mac per release (`packaging/MACOS.md`)       |
| win-64    | Linux x64 with Wine, or a Windows PC   | the bundle's licences and solvers; under Wine: a silent install, `smoke.ts` through `loadpath.cmd`, a silent uninstall          |
| linux-64  | Linux x64 (oldest glibc)               | the AppImage extracted: its samples solved, `smoke.ts` through its `loadpath`                                                   |

From the Apple-silicon Mac, the Linux and Windows builds run in an x86-64 Linux container
(`node packaging/src/container.ts release --platform linux-64 --verify`, `... win-64 ...`, and
`container.ts test-deb` for the .deb on a clean Debian), and `packaging/src/release-all.ts` makes
all three platforms' installers in one go. [packaging/PLATFORMS.md](../../packaging/PLATFORMS.md)
says what each build has been tested on, emulated or native.

The same command runs in `.github/workflows/installers.yml`, which starts only by hand
(Actions, Installers, Run workflow) with the platforms and whether to sign.

From the repo, studies live in `examples/` and tools come from `.tools/env/bin` (`LOADPATH_CCX`,
`LOADPATH_PYTHON`, `LOADPATH_GMSH` win). A packaged app uses `~/Documents/Loadpath`.

At every launch the same session is also served to agents on `127.0.0.1:7878`, behind its own
per-launch token, written to `<userData>/agent-token-<port>` (readable only by the user, written
again if it goes missing) and handed out at `<userData>/ipc/<port>.sock` (a pipe on Windows), both
removed at quit. There is no setting to turn it off. `loadpath mcp` reads the file, else asks the
socket; nothing without the token gets in. Reconnect Agents (app menu, or the title bar's agent
menu) writes the token again and restarts the agent server on the same port. Being always on costs no safety: only processes on this computer can reach the port, only one that can read your token file gets in, and web pages are turned away by the Origin check. Pause Agents in the menu stops agent edits. If the
port is taken, the app still opens and the title bar says agents can't connect and why
(`startCore` in `src/server.ts`; the page reads it from the bootstrap, then `agentServerChanged`).
A packaged app also ships the `loadpath` command (`<resources>/cli`, built by `scripts/build.ts`,
its launcher written by the afterPack hook). Install Command Line Tool (app menu; File on Linux;
none on Windows yet) links it into `~/.local/bin` or, with an administrator's password,
`/usr/local/bin` (`src/command-link.ts`); agents get no command for it, since it writes outside
the app. The .deb links `/usr/bin/loadpath` itself (`packaging/src/deb-scripts.ts`). On Windows
the command is `resources\cli\loadpath.cmd`, which agents' configs start through
`cmd /d /c` (`commandFor` in `packaging/src/cli-launcher.ts`). An AppImage or the portable
Windows .exe runs from a folder that is gone once it quits, so neither links the command nor
connects agents.
`LOADPATH_USER_DATA` gives the app another userData folder (the tests use a temp one). `preferences.json` holds
only the theme; keys from older versions are dropped on read.

`LOADPATH_SCREENSHOT=<file.png>` captures the window after load and quits (smoke test).
`LOADPATH_STUDY_DIR` gives the app another study folder (where it opens and copies samples), so a
test instance never writes into `~/Documents/Loadpath`.
`--test-copy=<port>` runs any build, packaged too, beside your own Loadpath: agents reach it on that
port, never 7878, and nothing of it is on the screen; `--test-copy=<port>,shown` opens a window titled
"Loadpath test copy" behind the others. It needs both folders above.

## Open question: native tools in a packaged app

The packaged app does not ship CalculiX, Gmsh or Python yet. Two options:

1. **Bundle a micromamba env per platform** as `extraResources` (built in CI per OS/arch from the
   same spec as `scripts/setup-tools.sh`). Works offline and is pinned, but adds a few hundred MB
   per installer and needs per-platform CI runners; the GPL tools stay separate processes.
2. **Download on first run** into `<userData>/tools` with progress in the UI. Small installers
   and tools can update separately, but first launch needs the network and we must verify
   checksums and handle partial installs.

Either way main passes the resolved paths as `tools` to `createSession`.
