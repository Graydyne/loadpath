# @loadpath/desktop

The Electron shell. Main runs the core session in-process and serves it to the renderer (the
separately built `apps/web`) on a random loopback port with a per-launch token. The sandboxed
preload hands the renderer `window.loadpathDesktop` (contract: `apps/web/src/client/desktop-bridge.ts`).

```sh
pnpm --filter @loadpath/web dev        # Vite on http://127.0.0.1:5178 (LOADPATH_WEB_URL overrides)
pnpm --filter @loadpath/desktop dev    # bundle main + preload, open against Vite

pnpm --filter @loadpath/web build
pnpm --filter @loadpath/desktop start  # load apps/web/dist on app://loadpath/
node packaging/src/build.ts            # stage this machine's tools (minutes; once per lock change)
pnpm --filter @loadpath/desktop dist   # this machine's installer in dist/ (dmg, nsis, or AppImage + deb)
```

`dist` builds the web app, main and preload and the notices, then packages this platform and arch
only; it stops first if the tools are not staged. The afterPack hook refuses an app missing the web
build, the tools or the notices (`packaging/src/app-resources.ts`).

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
`LOADPATH_USER_DATA` gives the app another userData folder (the tests use a temp one). `preferences.json` holds
only the theme; keys from older versions are dropped on read.

`LOADPATH_SCREENSHOT=<file.png>` captures the window after load and quits (smoke test).
`LOADPATH_STUDY_DIR` gives the app another study folder (where it opens and copies samples), so a
test instance never writes into `~/Documents/Loadpath`.

## Open question: native tools in a packaged app

The packaged app does not ship CalculiX, Gmsh or Python yet. Two options:

1. **Bundle a micromamba env per platform** as `extraResources` (built in CI per OS/arch from the
   same spec as `scripts/setup-tools.sh`). Works offline and is pinned, but adds a few hundred MB
   per installer and needs per-platform CI runners; the GPL tools stay separate processes.
2. **Download on first run** into `<userData>/tools` with progress in the UI. Small installers
   and tools can update separately, but first launch needs the network and we must verify
   checksums and handle partial installs.

Either way main passes the resolved paths as `tools` to `createSession`.
