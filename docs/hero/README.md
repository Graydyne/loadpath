# README hero

The README's hero demo: an authored miniature of Loadpath, not a screen recording. Claude Code
asks whether the L-bracket holds 500 N down with a safety factor of 2, Claude sets the study up
(its pointer picks the hole faces), runs it, and the von Mises plot sweeps onto the part with the
verdict a beat later. Typing `/clear` in Claude Code starts the loop again.

Built with the stageshow kit (`kit/`, vendored, see below). The screen recording made by
`scripts/record-demo.ts` at the repo root is a separate, secondary video.

## What is real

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

## Run it

```sh
npm install          # in docs/hero; Chrome must be installed for filming
npm run render       # only when the part, setup or renderer changes (needs .tools/env)
npm run dev          # http://127.0.0.1:5199/?theme=dark (or light); social.html for the preview
```

## Film and export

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
