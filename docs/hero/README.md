# README hero

## The robot arm link hero (link.html)

The README's first picture (`docs/images/hero-{dark,light}.gif`, MP4s and posters beside them).
Someone asks Claude Code, in a terminal beside the app, whether the bundled robot arm link holds
its payload with a safety factor of 2. Each Loadpath tool call lands in the terminal a beat before
the app reacts: the agent's pointer (drawn as the app draws an agent's) picks the root bolt holes,
which turn fixture green as "Root joint bolts" arrives in the tree, then the payload bolt holes,
then the study runs and the real von Mises plot sweeps over the part with the verdict card. Claude
Code answers with the verdict, `/clear` starts a new session, and the loop begins again.

What is real:

- `npm run render:link` (`scripts/real/render-link.ts`) runs
  `examples/robot-arm-link.loadpath.json`'s own setup in process with the server's session and
  writes `src/link/render/run.json` (the setup and the run's summary), `frame.json`, and per theme
  the viewport's ground and grid plus one layer per state of the part, all drawn by Loadpath's
  headless renderer from one camera. The bolt bores are too small from that camera for the
  renderer's glyphs, so the setup shows as tinted faces.
- `npm run transcript:link` (`scripts/real/transcript.mjs`) starts its own `loadpath serve` on a
  free port, drives the same setup through `loadpath mcp` as Claude Code would (two `study_apply`
  calls, then `study_run`) and writes every call and reply to `src/link/render/mcp.json`.
  `src/link/term.ts` takes the tool names, their commands and a line of each reply from it, and
  fails at load if its safety factor differs from the render's. The question and the agent's
  one-line plan are the only words written by hand.
- The terminal follows the look of the person's own terminal app (a warm grey frame with its
  lights and a sidebar toggle, the session in an inset pane with its title), drawn from scratch
  with no product name or logo; Claude Code's transcript is plain text in its own glyphs.

`src/link/run.ts` and `term.ts` read every word and number; the source is `src/link/LinkHero.tsx`
and `link.css`.

```sh
npm run render:link       # after the sample, the setup or the renderer changes (needs .tools/env)
npm run transcript:link   # likewise, for the terminal's tool calls and replies
npm run dev               # http://127.0.0.1:5199/link.html?theme=dark (or light)
node scripts/film.mjs "http://127.0.0.1:5199/link.html?theme=dark" --gate
npm run export:link       # docs/images/hero-*.gif, hero-*.mp4, hero-poster-*.png
npm run download-button   # docs/images/download-macos-{dark,light}.svg, the README's button
```

## The L-bracket demo (index.html)

An authored miniature of Loadpath, not a screen recording. Claude Code
asks whether the L-bracket holds 500 N down with a safety factor of 2, Claude sets the study up
(its pointer picks the hole faces), runs it, and the von Mises plot sweeps onto the part with the
verdict a beat later. Typing `/clear` in Claude Code starts the loop again.

Built with the stageshow kit (`kit/`, vendored, see below). The screen recording made by
`scripts/record-demo.ts` at the repo root is a separate, secondary video.

### What is real

- **The numbers.** `examples/l-bracket.step`, aluminium 6061-T6, `hole1` and `hole3` fixed,
  500 N on `hole2` towards −Z, target safety factor 2, run through Loadpath's MCP tools
  (`study_apply`, `study_run`). `npm run render` records the run (`src/render/run.json`: the
  setup commands and `results.summary`), and `src/run.ts` builds every word and number the demo
  shows from it: the question, the tool replies (shortened to fit, not cut), the answer, the
  verdict card and the legend. At the last render: holds, quality amber, safety factor 4.89
  against 2, weakest at the underside of the base next to `hole1` (von Mises 49.35 MPa against
  the 241.3 MPa design-minimum yield), two support-edge singularities excluded, hence "Trusted
  with caveats". Change the library or the setup and re-render; nothing is typed by hand.
- **Every picture of the part.** `npm run render` runs the same study in-process with the
  server's session (gmsh and CalculiX from `.tools/env`) and draws each state with Loadpath's
  headless renderer from one fixed camera: grey, the picked holes, the support and load glyphs,
  and the von Mises plot. `scripts/real/clean.ts` keeps the renderer's 3D pass only (no title,
  legend or callouts), recovers alpha by rendering over black and over white, and averages
  normals per CAD face (the renderer welds across faces, which streaks flat faces beside holes).
  Output: `src/render/<theme>/<state>.png` at 2× and `src/render/frame.json` (hole positions and
  the plot's range). The legend's top value comes from that range.
- **The geometry names.** In `l-bracket.step` the base has two holes (`hole1`, `hole3`) and the
  upright one (`hole2`), so the base holes are fixed and the load goes on the upright.

### Run it

```sh
npm install          # in docs/hero; Chrome must be installed for filming
npm run render       # only when the part, setup or renderer changes (needs .tools/env)
npm run dev          # http://127.0.0.1:5199/?theme=dark (or light); social.html for the preview
```

### Film and export

With the dev server running, one at a time (each starts a headless Chrome):

```sh
node scripts/film.mjs "http://127.0.0.1:5199/?theme=dark" --gate               # 960 wide
node scripts/film.mjs "http://127.0.0.1:5199/?theme=dark" --gate --width 390   # compact
npm run export        # docs/images/demo-{dark,light}.gif, demo-dark.mp4, demo-poster-{dark,light}.png
node scripts/social.mjs   # docs/images/social-preview.png (1280 × 640)
```

`export.mjs` steps the kit's virtual clock (`?record=1`) one frame at a time at 25 fps, so every
export is identical; it measures one loop as the gap between two "run" beats. GIFs are 15 fps,
960 wide (800 if one passes 6 MB). The posters are the payoff as reduced motion shows it.

## The vendored kit

`kit/` and the film scripts in `scripts/` (all but `export.mjs`, `social.mjs` and `real/`) are
copied from the stageshow skill (MIT, see `kit/LICENSE` and ATTRIBUTION.md) and kept as they are,
so updating is a plain copy; prettier and oxlint skip them. One deviation: the kit's bundled
third-party logo set (`kit/brands`, `parts/BrandMark`) is left out, since several of its marks
are under their owners' brand terms. Delete them again after an update and drop their exports
from `kit/index.ts` and `kit/parts/index.ts`. The Claude Code mark is the app's svgl copy
(`src/assets/claude-code.svg`). `src/glyphs.ts` is a copy of the app's own glyphs.
