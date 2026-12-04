# @loadpath/desktop

The Electron shell. Main runs the core session in-process and serves it to the renderer (the
separately built `apps/web`) on a random loopback port with a per-launch token. The sandboxed
preload hands the renderer `window.loadpathDesktop` (contract: `apps/web/src/client/desktop-bridge.ts`).

```sh
pnpm --filter @loadpath/web dev        # Vite on http://127.0.0.1:5178 (LOADPATH_WEB_URL overrides)
pnpm --filter @loadpath/desktop dev    # bundle main + preload, open against Vite

pnpm --filter @loadpath/web build
pnpm --filter @loadpath/desktop start  # load apps/web/dist on app://loadpath/
pnpm --filter @loadpath/desktop dist   # installers in dist/ (dmg, nsis, AppImage + deb)
```

From the repo, studies live in `examples/` and tools come from `.tools/env/bin` (`LOADPATH_CCX`,
`LOADPATH_PYTHON`, `LOADPATH_GMSH` win). A packaged app uses `~/Documents/Loadpath`.

"Let AI Agents Connect" (menu checkbox, or `agentAccess.set` from the renderer) is saved in
`<userData>/preferences.json`. While on, the same session is served on `127.0.0.1:7878` behind its
own per-launch token, written to `<userData>/agent-token-<port>` (readable only by the user)
while the listener runs. `loadpath mcp` reads that file to connect; nothing without the token gets in.

`LOADPATH_SCREENSHOT=<file.png>` captures the window after load and quits (smoke test).

## Open question: native tools in a packaged app

The packaged app does not ship CalculiX, Gmsh or Python yet. Two options:

1. **Bundle a micromamba env per platform** as `extraResources` (built in CI per OS/arch from the
   same spec as `scripts/setup-tools.sh`). Works offline and is pinned, but adds a few hundred MB
   per installer and needs per-platform CI runners; the GPL tools stay separate processes.
2. **Download on first run** into `<userData>/tools` with progress in the UI. Small installers
   and tools can update separately, but first launch needs the network and we must verify
   checksums and handle partial installs.

Either way main passes the resolved paths as `tools` to `createSession`.
