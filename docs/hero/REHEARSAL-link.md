# Rehearsal: robot arm link hero (link.html)

Gold: `hero-demo`. Kept its stage, its terminal satellite over the app's lower left, its beats (a
request, the work, the result, the verdict held) and the kit's parts. The terminal is Claude Code
in the style of the person's own terminal: a warm grey frame with a sidebar toggle and an inset
session pane. It shows no product name and no logo. Every line in it comes from the real tool
surface: `scripts/real/transcript.mjs` drives `loadpath mcp` against a real `loadpath serve` and
writes `src/link/render/mcp.json`. The part and the plot are Loadpath's headless renderer drawing
the bundled sample.

Beats: the request is typed and sent, and the plan line follows. Then `study_apply (material.assign,
support.add)` goes up a beat before the pointer picks the 8 root bolt holes: they turn fixture
green, "Root joint bolts" drops into the tree, and the call's reply line lands. The same happens
for `study_apply (load.add, study.set)` and the 6 payload bolt holes. Then `study_run` brings
Meshing, Solving and Finishing with the percent. The von Mises plot sweeps on, "Holds" arrives a
beat later, the call's "PASS, quality green" lands, and the answer streams in, quoting the
verdict. That frame is the poster, held 3.6 s. "/clear" is typed, everything the agent added
leaves, and the loop starts again. The loop is 16.6 s.

Captured: 960 dark and light (the loop, every 500 ms), the 390 compact design (dark, every 800
ms), the posters (reduced motion) and the exported GIFs (a frame sheet of the light one).

Gate: `rehearsal passed` at 960 dark, 960 light and 390.

Film lines that stand:

- **near aligned "Trusted" / "Show weakest spot" (8 px).** This is the app's own verdict card:
  the trust line has a chevron, and the buttons have their padding.
- **settle snap (1 px) on the run stage word.** It is the kit's Roll settling as the label width
  changes. It can't be seen at the exported 15 fps.
- **the ground image clipped by the window body.** The image is wider than the viewport on
  purpose: the grid is cropped by the window.
- **the caret jumps one character per key.** That is how a terminal caret moves.

Review (a fresh reviewer had only the frames):

- The app window floated with even margins and left an empty top-left corner → it now keeps one
  gutter from the top and left and runs off the right and bottom. The terminal shares its left
  edge.
- At 390 the verdict covered and ghosted over the terminal lines → it has its own slot under the
  window. When it arrives, the terminal's top slides down to make room. The terminal runs off the
  bottom and keeps its newest lines in view.
- At 390 the pointer's name chip was cut at the right edge → at the payload the chip flips to the
  pointer's left, as the app flips it.
- Both windows had grey lights → the app, the focused window, has coloured lights. The terminal
  keeps grey ones.
- The tree's agent dots didn't line up → they share one trailing column.
- Stands: "Run study" is the heaviest mark once the result is up to date. That is the app's own
  primary button. The verdict card and the answer line are where the eye lands.
- Stands: the terminal takes the lower left, so the plot has less of the frame than in the gold.
  The part still runs across the full width of the viewport.

Not checked:

- 390 in light.
- Every press at 40 ms steps.
- How the GIF looks on GitHub's own page backgrounds.
- Whether GitHub honours `prefers-reduced-motion` in `<picture>`. Browsers that don't simply show
  the GIF.
