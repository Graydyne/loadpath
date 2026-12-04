# Rehearsal: Loadpath README hero

Gold: `hero-demo` (kept: the window with a terminal satellite straddling its edge, named
targets, beats that overlap, one cursor; changed: the product is Loadpath's own window and
tokens, the satellite is Claude Code, and the payoff is the real von Mises plot instead of a
popup).

Beats: 1 the question typed in Claude Code; 2 `study_apply` while Claude's pointer picks `hole1`
and `hole3` (Fixed-1 arrives in the tree), then `hole2` (Force-1); 3 Run study, meshing then
solving on the run control; 4 payoff: the plot sweeps over the same grey part, the legend
follows, the verdict card a beat later, `study_run`'s result and the one-line answer; 5 `/clear`
in Claude Code, and the study steps back to the grey part. Loop 15.00 s (375 frames at 25 fps).

Captured: 960 (dark and light) and 390 (compact design, dark); reduced motion (the posters);
`--states`; the exported MP4 sampled at four frames; side by side with the gold's still.

Gate (loop, 960 dark and light; 390 dark): `rehearsal passed (necessary, not sufficient: references/verify.md and the fresh eye in review.md still stand)`.

Film:

- uneven inset (run button in the command bar) → States sizes to its widest state → a fixed
  132px run control whose button fills it.
- jumps and settle snaps on the run control (its width per state, then the rolling percent
  gaining a digit) → fixed width; the percent removed, the stage name and bar carry progress.
- coordinator review: stale numbers (yield now 241.3 MPa, safety factor 4.89) → re-ran the
  study, every number now read from the run's JSON (`src/run.ts`); the card's copy matched to
  the app's card; tool replies shortened to fit whole; the typing and solve beats tightened.
- terminal body overflowing its padding → line height 15px, the question's two lines reserved
  from the start, tool results hidden in the compact design.
- uneven gutters, framing (compact) → the compact window shortened to hold the part only,
  Claude Code over its foot and the verdict below, on a 14px gutter.
- "appears with no entrance" on the transcript's dots → Collapse `drop` (fade) for transcript
  lines; the running dot pulses colour, not opacity.
- caret touching the prompt text → the caret blinks, as a terminal's does.
- legend lingering on the grey part after the reset → it leaves with the plot, arrives 0.5 s
  after it.
- Stands: `jump: span height +15px` when the typed question wraps to its second line (the room
  is reserved; the text span itself grows, as typing does); `appears, then moves` on a States
  item (the kit's own crossfade travel); manual same-box content changes (typing, the stage
  name rolling).

Review: a separate reviewer given only four stills (posters at 960 dark and light, 390, the
states sheet) and the skill's review reference. Its points, and what was done:

- white strips round the posters → the film sheet's own margin, not the stage; stands.
- terminal ending well above its content, and the next prompt reserving two lines → fixed
  (`.lp-term__next` has no reserved height; the terminal is sized to the transcript at payoff).
- Claude's pointer resting on the legend's foot → it waits beside the upright, clear of the plot,
  legend and card.
- "Up to date" floating centred in the run control → left-aligned with the stage names.
- compact title bar showing a placeholder bar → the compact title bar is the lights alone.
- hatched rings over the hot spots → the renderer's marking of the excluded singular regions,
  which is what "Trusted with caveats" refers to; stands.
- "Weakest at the underside of the base" while the camera shows the top → the run's own words;
  stands (a camera from below would hide the loaded hole and the picks).
- the verdict said three times (tool reply, answer, card) → the coordinator asked for the reply
  line; stands.
- "Holds" not in a pass colour, the tree's placeholder rows, the loop seam in the states sheet
  (its last frame is past the loop's end), legend units → stand: the brief sets foreground for
  holds and red only on fail, the tree is required, and the exported loop is cut at its seam.

Assumptions: the hatched rings around the fixed holes are the renderer's own marking of the
excluded singular regions and stay; the agent pointer uses Claude's orange, not the app's agent
violet, since it is Claude's pointer in a demo about Claude Code.

Unresolved: the setup render in Loadpath itself still streaks flat faces beside holes (normals
welded across CAD faces in `packages/viewport/src/headless/mesh.ts`); the demo averages per face
instead. Worth an issue against the renderer.

Not checked: Safari and Firefox (exports are video and GIF, so only Chrome renders them); the
compact design in light; GitHub's own rendering of the GIFs in a README `<picture>`.
