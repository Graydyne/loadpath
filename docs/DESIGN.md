# Loadpath design brief

## Who it must feel familiar to

Most users arrive from SolidWorks Simulation, ANSYS Mechanical, Fusion Simulation or PrePoMax.
Keep their mental model intact; change the finish, not the layout. SolidCraft did the same for
SolidWorks/Fusion users (ribbon, browser tree, history bar), and Loadpath sits next to it.

Keep these conventions exactly:

- **Simulation study tree** on the left, in SolidWorks order: Part (with its material), Connections,
  Fixtures, External Loads, Mesh, Result Options, Results (Stress1 (-vonMises-), Displacement1
  (-Res disp-), Factor of Safety1). Right-click / `…` menus on items: Edit, Suppress, Delete, Rename.
  Warning triangles on items with problems. Suppressed items dimmed.
- **CommandManager** (now the floating command bar, see "Redesign" below; the tab names survive as
  its menus) ribbon across the top with tabs: Study, Fixtures, External Loads, Mesh, Run,
  Results, Report. Icon-over-label buttons, grouped, group label under each group (like SolidCraft's
  screenshot `docs/screenshots/sample-plate.png` in the SolidCraft repo). "Fixtures Advisor" and
  "External Loads Advisor" naming.
- **Properties panel** opens when you add or edit an item (fixture type cards: Fixed Geometry,
  Roller/Slider, Fixed Hinge; selection box listing picked faces as chips; value with unit; direction
  picker; OK ✓ / Cancel ✕). In SolidWorks it replaces the tree; we show it as a right-side inspector
  so the tree stays visible.
- **Viewport**: grey shaded part with black feature edges; fixtures drawn as green arrows/cones on faces,
  loads as purple/magenta arrows, exactly the colour coding SolidWorks users know. Triad bottom-left,
  view cube top-right. Results: smooth rainbow contour (blue → red) with **vertical legend on the left**,
  title "von Mises (N/mm^2 (MPa))", max/min annotations, yield strength marked with a red arrow on the
  legend, deformation scale text ("Deformation scale: 1,240"), probe labels with leader lines. Field
  titles and plot names come from one table, `packages/viewport/src/fields.ts`, shared with the
  headless renderer. The legend and the model readouts share one overlay column that ends above the
  triad, so the legend never covers them. Max/Min callouts are drawn where the result summary
  locates them (stress and displacement maxima, the factor-of-safety minimum).
  In a small window the legend keeps its height and the study tree scrolls, because the legend
  explains what is on screen.
- Units in SolidWorks notation where engineers expect it (N/mm^2 (MPa)), SI by default, unit
  switcher for imperial.

## What makes it better than the tools it replaces

1. **The verdict is the hero.** Next to the contour, a Verdict card states the answer in one
   sentence ("Holds. Minimum safety factor 1.4 against a target of 2.0. Weakest at the inside corner
   by hole2.") with a quality badge (green / amber / red) and the check list (equilibrium 0.02%,
   mesh quality, singularities, convergence). A singular stress is never shown as a red number: the
   card says why and offers "Add a fillet in SolidCraft".
2. **Agents are visible collaborators.** Every tree item and history entry shows who made it (a small
   person or agent glyph with the agent's name on hover). When an agent drives the app, a live agent
   cursor/ghost highlight shows the faces it is querying and selecting, and the Activity strip at the
   bottom streams its commands as readable sentences ("Claude added Force 500 N on face.top, −Z").
   The user can pause the agent or undo any step.
3. **Words work as well as clicks.** The selection box accepts typed names and queries
   ("the two mount holes", `hole1`, `holes.mount[*]`) with autocomplete from geometry names; hovering a
   name highlights the faces. Command palette (⌘K) runs any command by name.
4. **Pre-solve checks are inline, not a popup after Run.** The Run button shows "Ready" or the count of
   blocking problems; clicking the count jumps to the item and the fix.

## Visual language (cosmos.so-inspired restraint, instrument-panel precision)

References: cosmos.so search "engineering software interface" and "scientific data visualization dark
ui": near-black instrument panels, hairline rules, monospaced readouts, one signal colour, a lot of
quiet space; the colour comes from the result contour, not the chrome.

- Dark graphite chrome by default (`#0c0d0f` canvas, `#121316` panels, `#17181c` raised), with a
  light theme that echoes SolidWorks' light grey for users who want it. The 3D viewport is not
  graphite: it is SolidCraft's flat slate (`--vp-top` = `--vp-bottom` = `#2e3440`). Design tokens
  as CSS variables; never hard-code colours in components.
- Hairline borders `rgba(255,255,255,0.07)`; no heavy shadows; 6px radius on controls, 10px on panels.
- Type: Inter (UI, 13px base, 12px dense rows) and a mono (Geist Mono or JetBrains Mono) with
  `font-variant-numeric: tabular-nums` for every number, unit and coordinate.
- One accent for interaction (selection, focus rings, links, highlights): a cool blue `#4c8dff`
  (`--brand`; light theme `#2272d0`). Filled primary buttons use the darker `--brand-solid`
  (`#3172e4` dark, `#2272d0` light; hover `--brand-solid-hover`) so their white labels reach 4.5:1;
  white on `#4c8dff` is only 3.2:1. Every text token pair is held to WCAG AA by
  `apps/web/test/contrast.test.ts`. Semantic:
  fixtures green `#3ecf8e`, loads magenta `#d65bf0`, pass green, warn amber `#f5b14c`, fail red
  `#ff5d5d`. Agent identity: a soft violet `#a78bfa` used for agent glyphs, cursor and activity rows.
- **The viewport grid is as strong as SolidCraft's, never faint, and every mark on the viewport
  stands off its background, in both themes.** Against both ends of the background (`top` and
  `bottom` in `packages/viewport/src/tokens.ts`): minor grid lines at least 1.2:1, major lines at
  least 1.5:1, and fixtures, loads, selection, agent, fail and the triad axes at least 3:1.
  `packages/viewport/test/contrast-floors.test.ts` holds these floors; when one fails, darken or
  lighten the mark in its own hue, never weaken the floor.
  Why: the grid gives scale and orientation, so a faint one reads as missing; and when the dark
  background moved to slate, the view cube, picked against the old background, nearly vanished.
  A background change must re-check every colour drawn on it.
  <!-- 2026-12-07: "why cant we see the grid here in ours?"; "still cant see the grid as much as u can in solidpath"; "u cant see this ?" (the view cube) -->
- Motion: see **Motion** below; respect `prefers-reduced-motion`. Deformed-shape animation loops
  smoothly.
- Density: engineers want information. Compact rows (28px), but never cramped; align numbers right.

## Design identity: Pascal's Graphite system (decided 2026-12-03)

The user chose Pascal Editor (github.com/pascalorg/editor, MIT) as the reference for Loadpath's
components, design identity, panels, overlays and controls. The 3D viewport (background, grid,
view cube, glyphs, navigation) and the window chrome (title bar, document tabs) take SolidCraft
(github.com/tangency-labs/solidcraft, MIT/Apache code; its brand-licensed icons and logo are not
used) as their reference instead (decided 2026-12-07).

Adopt Pascal's Graphite design system
(`packages/viewer/src/ui/theme.css`, `packages/editor/src/components/ui`, `viewer-overlay.tsx`):
neutral graphite surfaces (canvas / raised / control / selected tokens), neutral primary, layered
elevation shadows, floating overlay docks over a full-bleed canvas, squircle corners, Inter + Geist
Mono at a 13px base, shadcn-style components. Credit Pascal in ATTRIBUTION for any adapted code.

What stays from the FEA world (the information architecture engineers rely on): the SolidWorks study
tree order, the Properties panel editing model, the CommandManager command groups (restyled in
Graphite, may become a floating command bar), fixture green / load magenta glyphs, the rainbow
contour with its vertical legend and SolidWorks titles, units notation, the verdict card.

Colour roles: neutral Graphite primary for buttons; violet (Pascal's accent) is the agent and AI
identity (agent cursor, glyphs, activity rows); the blue `#4c8dff` stays for selection, focus and
picked faces, so "selected" and "done by an agent" never look the same. The contrast test in
apps/web/test/contrast.test.ts must stay green. This section supersedes the earlier palette notes
where they conflict.

## Information density: show less, reveal on demand (decided 2026-12-03)

Match Pascal's restraint: the model is the screen, and chrome appears when it is needed. Current
build shows too much at once. Rules for the redesign:

- **Full-bleed canvas.** Panels float over it (Pascal docks) and collapse; nothing is permanently
  docked except a slim top bar.
- **One verdict line is always visible after a run**: headline + quality badge (principle 2: never
  a number without its status). Key numbers (SF, peak stress, displacement) sit under it; the check
  list, reactions table and singularity details open on click ("Trusted with caveats ▸").
- **Study tree**: show only folders that have content; hide empty Connections / Result Options
  nodes; secondary text (face counts, values) on hover or selection, not on every row.
- **Inspector appears only while editing or when something is selected**; otherwise hidden.
- **Activity**: collapsed to a small pill showing the latest action (e.g. "Claude added Force 500 N")
  that expands to the full feed; it auto-peeks while an agent is working, then settles.
- **Commands**: a compact floating command bar with the main verbs (Material, Fixture, Load, Mesh,
  Run, Results) and the rest in menus and the ⌘K palette, instead of a full always-open ribbon.
  Keep SolidWorks names on the verbs so FEA users still find them.
- **Viewport readouts** (Model / Study / Plot / Deformation lines): remove; fold the plot name and
  deformation scale into the legend header.
- Every element must earn its place: if it repeats something visible elsewhere, cut it. Budget at
  rest after a run: top bar, floating tree, legend, verdict card collapsed, view controls. Nothing else.

### Built (2026-12-03)

- The ribbon is gone. A floating command bar at the bottom centre carries Material, Fixtures,
  External Loads, Mesh, Run study and Results; it drops its labels when the right dock is open.
- The right dock shows one thing at a time (`lib/panels.ts`): the Properties panel while editing,
  the setup guide while the study cannot run, the verdict card after a run, otherwise nothing.
- The verdict card is sentences: "Fails: safety factor 1.44 against a target of 2." (the verdict
  word red only on a fail), "Weakest at …. Trusted." with caveats as a text link that opens the
  checks, one mono figures row, and text actions. Stale results say so in one line and dim the
  verdict as "Last run:"; trusted and stale are never said together.
- Probes are places on the mesh, not numbers: they read the active plot and ride the deformed
  shape (`lib/probe.ts`). Picking hits the shape as drawn. Singular regions are hatched from a
  separate trust attribute, so no false minimum-colour rim (`fields.ts` `isHatched`).
- Desktop window (opencode, Monocode, Diffusion; `docs/exemplars/desktop-ui-exemplars.md`): no
  native title bar; the 44px page bar is `[data-drag-region]` with traffic lights at {14, 15}; the
  window paints the stored theme's canvas first; closing mid-solve hides the window and the Dock
  bounces (and counts failures) when a background run ends.
- Hover, press and selected come from one alpha ramp (`--ramp-*`); dark depth is a 0.5px white
  ring and highlight. A running tree row shows a spinner in its icon slot, then a neutral check
  until looked at. Only the running word shimmers. Quantity fields are one row (label, field),
  scrub by dragging the handle (Shift ×10, Alt ×0.1), and explain themselves in a tooltip.

## Half a laptop screen (decided 2026-12-30)

People run Loadpath beside a terminal on one screen, about 735 to 865 px wide. It is the same
window showing less, never a second layout:

- The smallest window is `MIN_WINDOW` (`@loadpath/contracts/desktop`), 700 x 600: the least width
  where the right dock still fits beside the tree. A browser tab may be narrower; it stacks.
- On a canvas under 960 px (`isCompact`, `lib/panels.ts`) the study tree starts folded to its
  header, and the part is framed in the room the panels leave (`lib/view-room.ts`). It is framed
  again when the window or the open panel changes, until the person moves the view themselves; a
  new proposal frames it too, after the same grace an agent's `view.focus` gives them.
- A failed run's notice waits behind its icon there when the verdict already says why the run
  failed, because it would open over the verdict.
- A proposal lists one line for each change it counts, a mesh size or a removed item too, and folds
  the rest of the setup. At every width, pointing at a line or tabbing to it draws its load or
  fixture solid and lights its faces through the part, while the other proposed ones step back;
  pressing it turns the view to the place.
- The title bar gives its room to the shown tab, which is always whole and in sight.
- `test/ui/half-screen.test.tsx` holds this at four sizes: the proposal, its answers and where it
  acts are visible at each.

## Outside references (decided 2026-12-03)

Taken from vercel.com/design.md (+ design.dark.md), clerk.com/design.md, design.interfere.com and
loading.dev. Where they disagree with the hard rules below (Vercel's label-above-value stat strips,
Clerk's mono eyebrows and pill badges), the hard rules win.

- **Monochrome first.** Chrome is neutral; colour only carries meaning (fail, fixture, load, agent,
  selection) and always pairs with a word or shape. The contour is the colour on screen.
- **Spacing over boxes.** No card around every item, no nested panels; group with space and 1px
  hairlines. Each vertical gap step is at least 1.5x the one below; a heading has at least twice
  as much space above as below.
- **Surfaces by role, not colour** (Interfere): page, shell, container, card, sunken (the
  viewport well), overlay (floating docks), modal. Tokens are named this way.
- **Dark elevation** (Clerk): no drop shadows in dark mode; use an inset 1px white hairline
  (`inset 0 0 0 1px` at ~3%) and a slightly lighter surface instead.
- **Type** (Vercel): weights 400 body, 500 labels, 600 rarely; tracking -0.02em on headings
  under 24px; 13/18 for metadata. Mono only for numbers, units, coordinates and ids.
- **Tables** (reactions, probes, checks, report): numeric columns and their headers right-aligned,
  cells baseline-aligned, no repeated category cell down a run of rows, tabular numerals.
- **Charts** (convergence, sweep plots): square bars, zero baseline, direct labels instead of
  legends, thresholds (target SF, yield) as a dashed 1px line in the secondary text colour.
- **Focus**: 2px solid outline with 2px offset, never removed (selection blue in our case).
- **Motion** (Emil Kowalski's design-engineering rules, decided 2026-12-10): every transition
  takes a token from `apps/web/src/styles.css` (`--duration-*`, `--ease-out`
  `cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out`) through a motion utility, and
  `test/motion-tokens.test.ts` rejects any other time or curve. Hover colour 100ms `ease`; a press
  gives to scale .97 in 160ms; tooltips 125ms after a 500ms wait, neighbours at once; menus and
  popovers 180ms in, 120ms out, growing from their trigger; disclosures open to their height in
  200ms; dialogs 200ms in from scale .96 about their centre; exits quicker than entrances; toasts
  keep Sonner's 400ms `ease`. Nothing opened or closed from the keyboard moves (Base UI's
  `data-instant`), and the command palette and tree never animate: both are used many times a
  minute. Transitions, never keyframes, for anything that opens and closes, so it turns around
  mid-way. Never `transition: all`; never `ease-in`. Reduced motion keeps fades and drops every
  scale, slide, turn and height change. Theme change is instant.
- **Loading indicators come from loading.dev** (`loading-dev`, MIT, React 19): one spinner family
  app-wide at 14-16px in `currentColor`. A spinner only for waits with no measurable progress
  (connecting, opening a file); the solver run shows its real stage and progress instead
  ("Meshing 82k elements", "Solving 41%"), with loading.dev `Steps` beside the stage word as its
  four stages (`ui/run-stages.tsx`). Nothing appears for waits under ~300ms.
- **Ladders, not one-off colours** (Linear, as summarised at https://www.shadcn.io/design/linear): dark theme
  tokens form fixed ladders and components pick a rung, never a new hex. Canvas, then four surface
  steps a few points apart (Linear: `#010102`, `#0f1011`, `#141516`, `#18191a`, `#191a1b`), three
  hairlines (`#23252a`, `#34343a`, `#3e3e44`), four inks (`#f7f8f8`, `#d0d6e0`, `#8a8f98`,
  `#62666d`). Hierarchy comes from surface lift plus hairline, never shadow, gradient or a second
  accent. Keep Pascal's Graphite hues; adopt the ladder structure and the small step sizes. Small
  negative tracking on headings (about -0.4px at 22px, -0.6px at 28px), none on body. Linear's
  status pills and tracked eyebrow labels are marketing patterns and are not adopted.
- **Copy**: sentence case, numerals, no em dashes, no hype words; every action names a verb and
  its object ("Run study", "Export report", not "Go").

## Hard rules

- **No badges, no label-above-value stat blocks, no subtext.** AI-generated UI reaches for pills
  ("Trusted ›"), small labels above numbers ("Safety factor" over "1.44") and grey subtext under them
  ("target 2"). Don't. Say it in one sentence or one plain row instead. Quality status is a word in
  the sentence ("trusted", "trusted with caveats", "not trusted"), with at most a small dot, never a
  pill. Context like target, yield or limit goes inline ("1.44 of 2"), not on a second line.
  Timestamps appear on hover. One colour accent per card at most, and only for fail.

- **Components come from shadcn/ui** (Base UI flavour, themed with our tokens), installed in
  `apps/web/src/components/ui/`. A component that is not shadcn needs a one-line justification in
  `apps/web/COMPONENTS.md` (e.g. the R3F viewport, the result legend).

- **No eyebrows.** No small uppercase/letter-spaced labels above headings ("FIXTURES", "STEP 2").
  The heading stands alone; context goes in the heading or the description under it. This applies to
  every panel, card, empty state and dialog.
- **A toast is for something that happened, with at most one action.** One line, perhaps a
  description, one text action under it. A choice between two things is a dialog; a lasting state
  (a broken file, a missing setting) is a line on the panel where it is seen. `notify`
  (`apps/web/src/lib/toast.ts`) is the only way to show one, and its type takes one action.
- **A person never reads an absolute path.** Say the file's name; paths stay in agent JSON and logs.
- Every action in the UI is a command sent through the session (`docs/ARCHITECTURE.md`). The UI holds
  no study state the server does not have. Undo = `history.undo`.
- Keyboard: ⌘K palette, ⌘Z/⇧⌘Z, ⌘R run, Esc cancels Properties panel, F fits view, number keys for
  standard views. Every control reachable by keyboard with a visible focus ring.
- Empty states teach the next step in one line with one button. The no-part state is one filled
  "Open a STEP file" button (the line under the title says a file can also be dropped) and one quiet
  text link below it, "or open the sample bracket". Link SolidCraft lives in the command bar menus and the ⌘K
  palette, not in the empty state.
- One filled primary action per view. The command bar's Run study is the filled one; any other Run is an
  outline or text button.
- Copy is plain, short, specific. Engineers' terms (fixture, external load, von Mises, factor of safety),
  no marketing words.
