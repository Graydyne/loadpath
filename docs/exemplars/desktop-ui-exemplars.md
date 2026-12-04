# Desktop UI exemplars: opencode, Monocode, Diffusion Studio editor

Three desktop apps the user likes, read at the code level and mapped onto Loadpath. The aim is to
borrow how they feel (chrome, depth, type, status and inspector controls), not to change Loadpath's
FEA information architecture or its Pascal Graphite identity (`docs/DESIGN.md`).

| Repo                                                                                           | Commit read | Stack                                                   | Licence                                                              |
| ---------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| [anomalyco/opencode](https://github.com/anomalyco/opencode) `packages/desktop`, `app`, `ui`    | `6e2ed79`   | Electron + SolidJS                                      | MIT                                                                  |
| [hardbeat920/monocode](https://github.com/hardbeat920/monocode)                                | `09d0443`   | Tauri + React 19 + Tailwind v4                          | MIT (the GPUI native app pulls in Apache-2.0 Zed code; see `NOTICE`) |
| [diffusionstudio/editor](https://github.com/diffusionstudio/editor) `apps/web`, `apps/desktop` | `af570c1`   | Electron + SolidJS + Kobalte/shadcn-solid + Tailwind v4 | **MPL-2.0**                                                          |

On licences: code from the two MIT repos can be adapted with a credit line. MPL-2.0 is file-level
copyleft, so any Diffusion Studio file we copy keeps its MPL header and must stay MPL. Take patterns
and values from it and write the code ourselves. `DESIGN.md` mentions an `ATTRIBUTION.md` (for
Pascal), but the file does not exist yet. Create it when the first MIT-derived code lands.

Paths below are relative to each repo root. Diffusion Studio paths are under `apps/web/src/` unless
they say otherwise.

**Screenshots.** Monocode was run headlessly: Vite dev server, its own `tests/browser/*.html`
harness pages with a Tauri fixture, captured with headless Chrome or Playwright. Diffusion Studio's
web UI runs, but every screen sits behind a Supabase sign-in, so only the login page was captured
and its product screenshot was copied. opencode's renderer needs the whole bun monorepo and a
running server, which would have taken well over 5 minutes, so its repo screenshots were used
instead. All files are in
`/private/tmp/claude-501/-Users-tylergibbs-loadpath/0528af5f-19e6-49b5-af19-d131e7dcd9b4/scratchpad/shots/`.
The scratchpad is temporary, so copy any you want to keep.

- `monocode-workspace-performance.png`, `monocode-workspace-dark-classic.png` (2x),
  `monocode-workspace-dark-inset.png` (2x): the shell with sidebar, session list, title-bar tabs and
  composer.
- `monocode-session-pane.png`, `monocode-transcript.png`, `monocode-title-tabs.png`: a pane, the
  transcript, and the tab strip.
- `monocode-repo-screenshot.jpg`: the real macOS app, with glass, split panes and the changes
  panel.
- `opencode-repo-screenshot.png`, `opencode-e2e-session-project-menu.png`: the desktop settings
  dialog, the select menu and a menu.
- `diffusion-repo-screenshot.png`: the editor with assets, canvas, floating toolbar, timeline and
  inspector.
- `diffusion-web-login.png`: the sign-in wall.

---

## 1. opencode desktop

**Why it feels good.** It has two near-blacks: a `#080808` shell with `#161616` cards floating on
it at 10px radius, separated by 8px gutters. It has almost no borders: hairlines are 0.5px rings,
and dark surfaces get a top highlight. Colour is used almost only for state, and Inter runs at
off-grid weights. Running work is shown as motion inside existing slots, not as new elements.

### Window chrome

- macOS: `titleBarStyle: "hidden"`, `trafficLightPosition {x:14, y:14}`.
- Windows: `frame:false` plus `titleBarOverlay` with `color "#00000000"`, white or black symbols,
  and height `max(44, round(44*zoom))` (`packages/desktop/src/main/windows/defaults.ts:16-17, 49-81`).
- No vibrancy.
- **The first paint is never white.** `backgroundColor` is the background colour the renderer
  reported on its last run. When nothing is stored, it falls back to the default theme's
  `background-base` for the system light or dark setting (`defaults.ts:26-33`).
  `nativeTheme.themeSource` follows the app theme, so the traffic lights match it
  (`main/appearance.ts:49-71`).
- The renderer's titlebar is 36px on macOS and 44px on Windows. The traffic-light clearance is 74px
  divided by zoom (`packages/app/src/shell/titlebar/titlebar.tsx:77-85`). The 74px comes from the
  macOS 26 geometry: 14px buttons on a 23px pitch (`shell/sidebar-toggle.tsx:30-41`).
- The traffic lights are re-centred on the titlebar's measured centre line with
  `setWindowButtonPosition` (`titlebar.tsx:156-191`).
- **Drag regions are opt-out by rule, not per element.** The drag attribute maps to
  `app-region: drag`. Every `button, a, input, [role=button], [role=menuitem]`, every popover and
  every floating overlay is set to `no-drag` automatically, so menus drawn over the titlebar stay
  clickable (`packages/ui/src/styles/base.css:87-109`).
- Titlebar tabs are 28px tall (`h-7`) with `rounded-[6px]` (`tab-nav.tsx:456`). Between inactive
  tabs sits a 1.5×12px separator, hidden next to the active tab (`tab-nav.css:235-263`). The strip's
  edge fades are driven by CSS `scroll-timeline` (`titlebar.css:173-197`).

### Shell

- The shell is `bg-deep` with 8px insets. The sidebar defaults to 240px and ranges 136–640px; it
  sits directly on `bg-deep` with no border (`shell/shell.tsx:150, 292-311, 376-383`).
- Each pane is a card: `rounded-[10px] bg-base shadow-[elevation-raised]`
  (`packages/app/src/session/session-frame.tsx:17-27`), with `gap-2` gutters between cards.
- Resize handles are an invisible 8px strip centred on the edge, with no visible line
  (`packages/ui/src/components/resize-handle.css:1-40`).

### Tokens (`packages/ui/src/styles/tokens/colors.css:4-16`, `tokens/theme.css`)

The grey ramp has 13 steps:

| Step | Hex     |
| ---- | ------- |
| 50   | #ffffff |
| 100  | #fafafa |
| 200  | #f2f2f2 |
| 300  | #eeeeee |
| 400  | #dbdbdb |
| 500  | #aeaeae |
| 600  | #808080 |
| 700  | #5c5c5c |
| 800  | #3a3a3a |
| 900  | #2e2e2e |
| 1000 | #242424 |
| 1100 | #161616 |
| 1200 | #080808 |

Semantic tokens map onto it (`theme.css:5-70` light, `:395-455` dark):

| Role                                 | Dark                            | Light                           |
| ------------------------------------ | ------------------------------- | ------------------------------- |
| shell (`bg-deep`) / card (`bg-base`) | #080808 / #161616               | #fafafa / #ffffff               |
| layers 01–04                         | #242424 #2e2e2e #3a3a3a #5c5c5c | #fafafa #f2f2f2 #eeeeee #dbdbdb |
| text base / muted / faint            | #fafafa / #aeaeae / #808080     | #161616 / #5c5c5c / #808080     |
| border muted / base / strong         | white 8 / 10 / 20%              | black 8 / 10 / 20%              |
| hover / pressed overlay              | white 6% / 10%                  | black 4% / 8%                   |
| focus ring                           | #a2bcff                         | #7698fd                         |
| accent                               | #3b5cf6                         | #3b5cf6                         |
| success / warning / danger text      | #6bd586 / #f2cf76 / #f17471     | #198b43 / #cb9f34 / #b82d35     |
| scrim                                | black 60%                       | black 40%                       |

The other 44 themes generate their ramps in OKLCH and enforce contrast by searching lightness
(`ui/src/theme/color.ts:188-312`). The default theme pins the static values.

**Elevation in dark mode** (`theme.css:488-494`):

- raised: `0 -0.5px 0 white6%, 0 0 0 0.5px white16%, 0 1px 2px black30%, 0 2px 4px black30%`
- floating: the same top highlight and ring, with drops of `0 4px 8px` and `0 8px 16px`

In light mode the recipe is a 0.5px black-12% ring plus soft drops.

### Type, spacing, radii

- Fonts: Inter variable and "OpenMono", a ligature-free mono.
- Sizes 13/14/16/20px; weights **440 regular, 530 medium, 670 bold**
  (`packages/ui/src/styles/theme.css:2-14`). Fixed 12/16/20px line heights. Body is `13px/440`.
- Radii: 2 (kbd), 4 (tooltip), 6 (rows, tabs, menus), 10 (panels), 12px (dialogs).
- The tracking tokens are unitless (`-0.16`), which is invalid CSS, so they do nothing
  (`theme.css:19-20`). Don't copy them.

### Status without badges

- **The tab close slot doubles as the status slot.** It is 20×20 and shows one of four states,
  swapped back to the close button on hover (`tab-nav.css:12-90`):
  - busy: a 14px `ActivityRing`
  - unread: a 7px accent dot
  - attention: the warning colour
  - failed: the danger colour
- The busy spinner, "Soft Radar", is a 5×5 dot grid with a sweeping lit head. Unlit dots rest at
  0.2 opacity, one loop takes 1.8s, and it draws in `currentColor`
  (`ui/src/components/spinner-radar.ts:1-31`).
- **Shimmer text** marks running work. A 5.2ch window sweeps from weak to strong text in 1200ms,
  45ms per character (`ui/src/typography/text-shimmer/text-shimmer.css:1-90`). It is used for the
  "working" status line, and the line keeps its height when empty so rows don't jump
  (`packages/session-ui/src/timeline-next/status-line.tsx:5-33`).
- Subagent state is a 3×10px bar plus a word in the state colour (`timeline-next.css:329-366`).
- One lapse: failed tools use a `Badge variant="danger"` (`tools/error-card.tsx:138`).

### Rows, palette, kbd, scrollbars, focus, motion

- **File-tree row** (`ui/src/styles/file-tree.css:40-285`):
  - 28px tall, 6px gap, 6px radius, muted text.
  - Hover uses the hover overlay; selected uses the pressed overlay plus base text.
  - Transitions are 120ms.
  - Change letters are 11px/530, uppercase and tabular, in the state colour.
- **Command palette** (`packages/app/src/shell/commands/dialog.css:145-236`,
  `ui/src/overlays/dialog/dialog.css:163-176`):
  - `min(100vw-32px, 680px)` wide.
  - 28px transparent input; 32px rows.
  - The active row gets only the hover overlay; section headers are 12/18px in faint text.
- **Kbd** (`ui/src/data-display/keybind/keybind.css:24-80`):
  - 14px tall, radius 2, layer-03 background.
  - 11px/530, uppercase, tabular.
  - Shown on sidebar rows only on hover or focus.
- **Tooltip**: 11px/530, `4px 6px` padding. 120ms in and 80ms out, with a 600ms open delay
  (`overlays/tooltip/tooltip.css:15-38`).
- **Scrollbar** (`ui/src/styles/scrollbar.css:16-79`):
  - The track is 8px with a 2px transparent border, so the thumb reads as a 4px pill.
  - The thumb is invisible until the container is hovered, then `border-muted`; `border-strong`
    on hover or drag.
  - Minimum thumb 32px.
- **Focus**: `2px solid` with 2px offset. Inside clipped containers such as full-width rows and the
  titlebar, the offset is -2px (`base.css:202-213`, `titlebar.css:136-140`).
- **Motion**:
  - `ease.out = cubic-bezier(.22,1,.36,1)` (`ui/src/motion/waapi.ts:3`).
  - Springs with no bounce: 0.3s, 0.4s and 0.55s.
  - Sidebar peek 0.18s.

---

## 2. Monocode

**Why it feels good.** The whole UI comes from **one ink colour at different opacities** over one
background. There is macOS glass under a 40px titlebar that holds the tabs. Type is compact
(13/12/11px) and weights stop at medium. Status shows as an icon swap plus a coloured word, and
there are no pills. Primary actions are white on black; the accent blue is kept for "live".

### Window chrome

- Tauri window (`src-tauri/tauri.conf.json:18-29`):
  - `titleBarStyle "Overlay"`, `hiddenTitle`, `transparent`.
  - `backgroundColor "#171717"`, which equals the dark background, so there is no flash.
- **The traffic lights are placed by hand.** Tauri's `trafficLightPosition` made them jump during
  resize. The constants are `TAB_BAR_HEIGHT 40`, `BUTTON_SIZE 14`, `LEFT_MARGIN 12` and
  `TOP_INSET (40-14)/2 = 13` (`src-tauri/src/macos.rs:7-11, 50-55`).
- Glass is an `NSVisualEffectView` with material `UnderWindowBackground`, default blur 24. It is
  switched on only after the first paint, so the Dock bounce doesn't show frosted desktop
  (`macos.rs:57-59, 95-97, 248-255`).
- The titlebar is a `<header>` with `h-10 border-b border-stroke` and
  `data-tauri-drag-region="deep"`, so labels and spacers drag too. Tabs and buttons opt out
  (`src/app/shell/TitleBar.tsx:1122-1131, 372, 399`).
- Traffic-light inset: a `w-[78px]` spacer (`TitleBar.tsx:1143`).
- **Titlebar tabs** (`TitleBar.tsx:409-484`):
  - The tab is a 30px plate in the 40px bar (`h-7.5 rounded-md px-2`).
  - Active: `bg-selection`. Inactive: `text-content/50`.
  - The close button appears only on hover.
  - Long titles fade out through a mask instead of an ellipsis (`src/styles/index.css:910-919`).

### Shell

- Session sidebar: 260px by default, 200–560px (`src/app/shell/Sidebar.tsx:248-259`). Hovering
  within 6px of the left edge peeks a collapsed sidebar out, with a 180ms grace before it closes.
- **Resize handle**: a 6px invisible strip over a 1px border. Hover shows `content/10`, dragging
  `content/15`. It has `role="separator"`, and double-click resets the width
  (`Sidebar.tsx:3189-3203`).
- Split sash: a 1px `bg-stroke` line with ±6px of hit area (`features/workspace/ui/PaneTree.tsx:1027-1049`).
- **Scroll edges fade** over the last 2.5rem with a mask (`index.css:921-958`).

### Tokens (`src/styles/index.css:30-230`)

- Every colour comes from one formula:
  - `--color-background-base: hsl(var(--theme-hue) var(--theme-saturation) var(--background-lightness))`
  - `--color-content`: the same, with `--content-lightness`
  - Defaults: hue 240, saturation 0%.
- Dark: background 9% (#171717), content 92% (#ebebeb). Light: 97% (#f7f7f7) and 18% (#2e2e2e).
- Text levels are opacities of content:
  - full: primary text
  - `/80`: row titles
  - `/50`: secondary text
  - `/45`: metadata
  - `/40`: placeholders
- Stroke: content at **7%**.
- Selection strengths are set in CSS:
  - dark: subtle 8%, selection 10%, strong 12%, hover 15%, emphasis 20%
  - light: 5%, 6%, 7%, 10%, 14%
- Accent `hsl(211 92% 62%)`. Running is shown in `text-accent`, done in `emerald-400`, needs
  approval in `amber-400`, errors in `red-400`.
- **Dark mode uses borders and blur instead of shadows.** Light mode adds soft two-layer shadows,
  e.g. the composer's `0 6px 24px content/9%, 0 2px 6px content/6%` (`index.css:596-605, 1949-1955`).

### Type

- The system font on macOS; mono is `ui-monospace, SFMono-Regular`.
- Sizes by frequency: 12px (448 uses), 11px (337), 13px (249).
- Weights: `font-medium` 205 uses, `font-semibold` 64, bold once. Almost no tracking.
- `--leading-label: 1.4` keeps descenders inside tight tabs (`index.css:31`).
- Icons are 14px with `strokeWidth 1.75` throughout.

### Status without badges

- **Braille spinner** `⠋⠙⠹…`, 80ms per frame, 11px, in the accent colour
  (`src/features/sessions/ui/TerminalSpinner.tsx:3-28`). **It replaces the item's own icon while
  the item is busy, then becomes an emerald check until the user has seen the result**
  (`Sidebar.tsx:5290-5321`). Tabs follow the same sequence (`TitleBar.tsx:295-318`).
- **Status line**: an 11px tabular line coloured by state: "Working..." in accent, "Done" in
  emerald, "Need approval" in amber with an icon, otherwise a relative time at /45
  (`Sidebar.tsx:4966-5003`).
- **Needs approval** gives the whole card a dashed border (`Sidebar.tsx:5256`).
- **Shimmer** runs over 40%-ink text: 1.4s for busy project names, 1.6s for "Thinking…"
  (`index.css:2627-2651`).
- **Dots**: a 6px accent dot for unread. The icon under a dot gets a radial-mask cutout with a 2px
  gap (`index.css:452-472`).
- **Pending approvals** show as a red count on the macOS Dock icon (`macos.rs:114-116`).

### Rows, empty and loading states, palette, focus, motion

- **Rows** never get a bordered box; each is a tinted `rounded-md` fill. Rest is `/80` or opacity
  0.65; hover is `content/5`; selected is `bg-selection`.
- **File tree**: 30px rows, 12px indent per level, keyboard focus as an inset 1px accent/40 outline
  (`features/files/ui/FileTree.tsx:1310-1316`).
- **First load is deliberately blank**, because a placeholder that only flashes reads as a glitch
  (`Sidebar.tsx:2693-2700`). A filter with no results gets one 12px /50 line; a genuinely empty
  project gets an illustration and one line (`features/sessions/ui/SessionsEmpty.tsx:44-60`).
- **Palette** (`features/files/ui/FilePicker.tsx:222-356`):
  - `top-[12%]`, `min(560px, 100vw-24px)` wide, `backdrop-blur-xl`.
  - 32px rows.
  - Kbd: `font-mono text-[10px] content/50` on a `content/5` fill.
- **Scrollbars** are hidden app-wide (`index.css:312-322`).
- **Focus** shows only for the keyboard: a mouse click blurs the element (`Sidebar.tsx:5260-5268`).
- **Motion**:
  - feedback 120ms, reorder 160ms, tab close 200ms
  - ease `cubic-bezier(0.22,1,0.36,1)`
  - popovers open in 170ms `cubic-bezier(0.16,1,0.3,1)`, from scale .94 and 8px toward their
    anchor; only the content animates, the glass layer stays still
  - modals take 200ms from `translateY(8px) scale(.98)` (`index.css:141-145, 3804-3832, 4205-4231`)

---

## 3. Diffusion Studio editor

The closest analogue to Loadpath: a full-bleed canvas, a floating tool bar, a fixed inspector, a
timeline, and long renders.

**Why it feels good.** Structure is nearly invisible: in dark mode, borders are white at 3% and 6%,
and regions are split by 1px grid tracks. The canvas and the panels share one `#121212`. A single
accent, `#008CFF`, marks only what can be acted on. Type is 10–11px at weight 450, so a 264px
inspector holds dense 28px fields. Every numeric field can be scrubbed.

### Window chrome (`apps/desktop/src/main.ts`)

- macOS: `titleBarStyle "hiddenInset"`, `trafficLightPosition {x:14,y:14}`, `vibrancy "sidebar"`,
  `backgroundColor "#00000000"` (`:286-292`). A native addon sets an 18px window corner radius.
- Windows: `titleBarOverlay` 40px tall in `#121212` with `#a1a1a1` symbols, recoloured when the
  theme changes (`:69-73, 110-113, 296-299`).
- Drag region: a fixed 40px strip with `-webkit-app-region: drag`. Floating controls opt out with
  `no-drag` (`pages/editor.tsx:247`, `components/canvas/toolbar.tsx:212`).
- **Closing the window during a render only hides it.** Main is told the app is busy, so the
  render keeps going (`app.tsx` `ReportRendering`, `WINDOW_SET_BUSY`).

### Shell and canvas framing

- The editor is one CSS grid:
  - columns: `${left}px 1px 1fr 1px 264px`
  - rows: `1fr 1px ${timeline}px` (`pages/editor.tsx:200-206`)
  - The 1px tracks are `border-strong`, white at 6%.
  - The column change animates over 200ms ease-out, enabled only after two animation frames so the
    first paint doesn't animate.
- The canvas is plain `bg-background`, full bleed, with no frame or checkerboard
  (`components/canvas/canvas.tsx:92`).
- The inspector is a fixed 264px. The timeline is 234px by default (minimum 120) and minimises to
  its 36px ruler.
- **Resize handle**: a 3px invisible hit zone over the 1px line. **The line turns the accent colour
  on hover and while dragging** (`editor.tsx:261-268`).
- **Floating toolbar** over the canvas (`toolbar.tsx:194-264`, `toolbar-slot.ts:10-17`):
  - `rounded-xl p-1.5 bg-background border border-border-strong`.
  - The user can drag it to six slots, each 16px from an edge.
  - While dragging, ghost targets show as `bg-foreground/6`, and the hovered one widens from 42px
    to 220px.
- **Panel section** (`components/ui/panel-section.tsx:30, 47`): header `h-10 border-t px-4`,
  11px/450 title; body `px-4 pb-3 gap-2`.
- **The inspector's top border appears only once its content has scrolled**
  (`ui/control-scrollarea.tsx:65-140`).

### Tokens (`index.css:120-217`, dark under `[data-kb-theme="dark"]`)

| Role                                     | Dark                                | Light         |
| ---------------------------------------- | ----------------------------------- | ------------- |
| background (panels and canvas)           | hsl 0 0% 7% (#121212)               | #fff          |
| canvas / popover                         | 9%                                  | 91% / 95%     |
| foreground / muted                       | 95% / 95% at 64% alpha              | 9% / 45%      |
| hover, `accent`, `secondary`, input fill | white 6%                            | 95%           |
| border / strong / input                  | **white 3% / 6% / 9%**              | 91% / – / 88% |
| primary, ring                            | `hsl(207 100% 50%)` = #008CFF       | same          |
| selection ("on" button)                  | `hsl(207 99% 22%)`, text 207/100/90 | –             |
| destructive                              | `hsl(0 79% 54%)`, tint at 24%       | –             |

The timeline is drawn on a canvas with hardcoded colours: bg `#1C1C1C`, playhead `#008CFF`, snap
and scrubber `#F43535` (`engine/timeline/constants.ts:64-133`).

### Type and density

- Fonts: Inter variable with optical sizing, and JetBrains Mono with a slashed zero
  (`index.css:6-31`).
- `--text-xs 11px`, `--text-xxs 10px`. Chrome is almost all 10–11px.
- **Weight 450 is the emphasis weight; nothing is bold** (`index.css:36`, `ui/button.tsx:17`).
- Buttons are 28px tall (`h-7`): icon 24×28, square 28×28, dropdown caret 16×28.
- Toolbar groups are `[tool + caret]` pairs with `gap-1`, `gap-2` between groups, and a
  `min-h-5` separator. **The active tool is shown only by text colour** (foreground versus muted).
- **Tooltips open and close with no delay.** The shortcut follows the label as muted text, not as
  a key cap ("Move V") (`ui/tooltip.tsx:18-75`).

### Inspector controls

- **Property row**: a `w-16` muted, truncated label on the left, then a `flex-1` field with
  `gap-2`. X/Y pairs use a two-column grid. **Right-clicking a row opens Reset**, disabled when the
  value is already the default (`ui/control-group.tsx:29-33`, `transform/offset-row.tsx:49-80`).
- **Number field** (`ui/text-field.tsx`):
  - `h-7 rounded-md bg-input px-2`, 10px text.
  - The leading icon is the scrub handle (`cursor-ew-resize`).
  - Value = start + Δx × step × 3; Shift ×10. There is no fine modifier and no pointer lock.
  - Arrow keys step (Shift ×10); Enter commits.
  - **The unit is shown inside the field**, and typing a different suffix changes the unit.
  - Lines `:198, 278-309, 341-344, 406-450`.
- **Slider input**: the whole field is the slider (`ui/slider-input.tsx`):
  - A muted fill from the left.
  - A 2px grip that grows from 12px to 16px while dragging.
  - A 4px drag threshold, pointer capture.
  - A click without dragging types instead; Esc cancels.
  - Lines `:22-23, 83-264`.
- **Keyframe toggle**: a 6px diamond inside the field's right end, with three states: hollow muted,
  hollow accent, filled accent (`ui/keyframe.tsx:100-121`). This is a compact per-field state
  marker without a badge.
- **Focus**: an inset 1px ring box-shadow, 0.2s (`index.css:296-305`).

### Timeline and history

- The timeline is canvas-drawn (`engine/timeline/config.ts`):
  - 36px ruler, clips 28–116px tall (default 40), 4px clip radius.
  - Selected clip: 2px ring. Unselected: 1px dark stroke.
- The playhead is a 1px accent line over a 3px dark outline. It leaves a spring-damped motion-blur
  trail (`render/playhead.ts:22-130`).
- **Undo has a 100-step stack but no visible history.** It exists only as Edit-menu items
  (`engine/history.ts:52`, `sidebar-left/project-menu/edit-menu.tsx:36-41`). Loadpath's
  agent-attributed history is already ahead here.

### Long-running work

- **Export takes over the whole window** (`components/sidebar-right/inspector/export-progress.tsx:47-100`):
  - a 14px title
  - a 6px `rounded-full bg-foreground/10` track with an accent fill
  - below it, "~Xm Ys remaining" muted on the left and "NN%" on the right, both tabular
  - "Cancel Export", which confirms with "Stop exporting?"
- Results arrive as toasts: "Export complete", or `toast.error("Export failed", {description})`
  (`context/export.tsx:104-117`).
- **After a failed compile, the canvas keeps the last good render** (`pages/editor.tsx:127-131`).
- **Agent activity feed** (`agent-chat/items.tsx:77-104`, `agent-chat/activity.css:10-60`):
  - 24px rows.
  - A spinner, a check or a red × icon.
  - A 1.6s linear shimmer on the running label, dropped under reduced motion.
  - Details open under `border-l pl-2`.
  - "Thinking" uses a stepped ellipsis on a fixed 1.2em tail, so the label doesn't jitter.

### Other

- Menus: 28px items. The highlighted item is filled accent with white text, as on macOS
  (`ui/context-menu.tsx:109, 227`).
- Palette: at 20vh, `max-w-xl`, 36px rows with the highlight drawn as an inset 32px fill, opening
  in 100ms from zoom .98 (`components/commands/palette.tsx:87-233`).
- Scrollbars are hidden, and focus outlines are suppressed except on text fields
  (`index.css:258-272`).

---

## Where they conflict with DESIGN.md (our hard rules win)

| Exemplar does                                                                                                                                                                       | Our rule                                                        | What we do                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| opencode `Badge variant="danger"` "Failed"; the "DEV" pill; Diffusion's duration chips and "Active" tag; Monocode's "+1 −1" diff counts and the counter bubble next to "CHANGES"    | No badges or pills                                              | Put the state in the sentence or the icon slot, with at most a small dot.                                     |
| Monocode's uppercase "CHANGES" header; opencode's 12px faint section headers in the palette                                                                                         | No eyebrows                                                     | Use the heading alone. Palette groups may keep a plain sentence-case heading if it is the group's only title. |
| Monocode's two-line tabs and session cards (title, then /45 meta line); opencode's settings rows (label, then grey description); Diffusion's empty state (title, hint, two buttons) | No grey subtext; empty states have one line and one button      | Show meta on hover or inline in the same row. Empty states stay at one line and one button.                   |
| opencode dark elevation drops `black30%` shadows                                                                                                                                    | Dark mode has no drop shadows (Clerk rule)                      | Take only the 0.5px ring and the −0.5px top highlight.                                                        |
| Monocode and Diffusion hide scrollbars; Diffusion suppresses focus outlines and selects everything with `user-select:none`                                                          | Visible focus on every control                                  | Use opencode's hover-reveal scrollbar and keep the 2px focus ring.                                            |
| Diffusion shows export as a full-screen takeover                                                                                                                                    | Progress is inline, never a modal; the run shows its real stage | Use the progress-row design inside RunControl, not the takeover.                                              |
| Diffusion fills highlighted menu items with the accent; tooltips open with 0ms delay                                                                                                | Blue means selection and focus; one primary                     | Highlight with the neutral `--hover` fill. Delay the first tooltip, then open the rest instantly.             |
| Diffusion type at 10–11px                                                                                                                                                           | 13px base, 12px dense, 11px caption (type-scale test)           | Keep our scale. Borrow the weights, not the sizes.                                                            |

---

## Adopt for Loadpath

Each item names the file to change and what to change. Roughly ordered by impact per effort.

### Window chrome: `apps/desktop/src/window.ts`, `apps/web/src/components/shell/TitleBar.tsx`, `apps/web/src/styles.css`

1. **Hide the native title bar and put the traffic lights in our 44px bar.** The window currently
   uses the default frame (`window.ts:79-95`).
   - On darwin, set `titleBarStyle: "hidden"` and `trafficLightPosition: { x: 14, y: 15 }`, which
     centres the 14px buttons in the `h-11` header: (44−14)/2 = 15 (pattern from opencode
     `defaults.ts:49-81`).
   - On win32, set `titleBarStyle: "hidden"` with
     `titleBarOverlay: { color: "#00000000", symbolColor, height: 44 }`, and update `symbolColor`
     when the theme changes.
   - Expose the platform through the preload.
2. **Make the first paint match the theme.** Pass `backgroundColor` as `--app` for the stored theme
   (`#0b0b0d` dark, `#f6f6f7` light). Set `nativeTheme.themeSource` from the UI theme, as opencode
   does in `appearance.ts:49-71`. Persist the theme in `apps/desktop/src/prefs.ts` so main can read
   it before the renderer loads.
3. **Drag regions by rule.**
   - In the base layer of `styles.css`, add
     `[data-drag-region] { app-region: drag }`.
   - Add `[data-drag-region] :is(button, a, input, [role=button], [role=menuitem], [role=combobox]), [data-slot$=-content] { app-region: no-drag }`
     (from opencode `base.css:87-109`).
   - Put `data-drag-region` on the `TitleBar` `<header>`.
   - When the platform is darwin and the window is not full screen, prepend a 78px spacer
     (Monocode `TitleBar.tsx:1143`). Drop it to 12px in full screen.
   - Add a test that renders the title bar and checks every interactive descendant resolves to
     `no-drag`, so a new button can't silently become undraggable.

### Tokens and depth: `apps/web/src/styles.css`

4. **Dark elevation as ring plus highlight, without drops.** Replace dark `--shadow-float` with
   `0 -0.5px 0 rgb(255 255 255/0.06), 0 0 0 0.5px rgb(255 255 255/0.12)` (opencode raised minus
   its black drops, as our no-drop-shadow rule requires). Do the same for `--shadow-pop`. Keep
   light mode's soft two-layer shadow (Monocode's composer recipe is a good reference:
   `0 6px 24px ink/9%, 0 2px 6px ink/6%`). Run `test/contrast.test.ts` afterwards.
5. **Build interaction fills from one alpha ink ramp.**
   - Dark: `--hover` 5% → 6%, `--press` 8% → 10%.
   - Change `--selected` from opaque `#33333a` to `rgb(255 255 255/0.10)` so it reads the same on
     `.float` and `.dock` (Monocode 10%, opencode 10%).
   - Light: 4%, 8%, 6% black.
   - `--line` at 7% already matches Monocode's stroke; keep it.
6. **Weights.** Try Inter variable at 450 for 12–13px labels in dark mode (opencode 440/530,
   Diffusion 450). Light text on dark renders heavier, so `font-medium` (500) on every label reads
   louder than it needs to. Add a `--font-weight-label: 450` token and use it where rows use
   `font-medium`. Keep 600 for card headlines.

### Rows, tree and status: `components/tree/TreeRow.tsx`, `components/activity/ActivityDock.tsx`, `components/shell/RunControl.tsx`, `components/ui/spinner.tsx`

7. **Show status in the icon slot.** While a tree item's work runs (mesh, solve, result plot), swap
   its 16px icon for the loading.dev spinner. When the work finishes, swap in a check in `--pass`
   until the user selects the item, then return the normal icon (Monocode
   `Sidebar.tsx:5290-5321`; opencode tab close slot). Warnings keep their triangle. This adds no
   new elements and keeps the row width fixed. Make the slot a typed `status` prop
   (`"idle" | "busy" | "done-unseen" | "warn"`) so invalid combinations can't be rendered.
8. **Shimmer only the word that is running.** Add a `.shimmer` utility with a 1.4s linear gradient
   sweep from `--text-faint` to `--text`, disabled under reduced motion (Monocode
   `index.css:2627-2651`, Diffusion `activity.css:10-25`). Apply it to the stage word in RunControl
   ("Meshing", "Solving") and to the running row in ActivityDock. The numbers stay static and
   tabular.
9. **Activity rows.**
   - Rows are 24–28px with one leading status icon: spinner, check, or × in `--fail`.
   - Details open under `border-l border-line pl-2` (Diffusion `items.tsx:77-104`).
   - A finished agent turn collapses to one line, "Worked for 2m 39s ▸" (Monocode transcript), which
     matches our "Trusted with caveats ▸" disclosure pattern.
   - Use a stepped ellipsis on a fixed-width tail for "Thinking…".

### Long runs: `components/shell/RunControl.tsx`, `apps/desktop/src/main.ts`

10. **Progress row.**
    - Keep progress inline. Add the remaining-time estimate on the left and the percent on the
      right, both `.tnum`, under a 6px `rounded-full` track (`bg-press` track, `bg-primary-fill`
      fill) (Diffusion `export-progress.tsx:47-68`).
    - Cancel is a quiet text button that confirms ("Stop the solve?", with Continue and Stop solve).
    - Success and failure arrive as Sonner toasts that say what happened ("Study solved in 41 s",
      "Solve failed: <reason>").
    - After a failed re-solve, keep showing the previous result, with the verdict saying it is
      stale (Diffusion keeps the last good render).
11. **Runs survive the window and report through the Dock.**
    - Closing the window during a solve hides it instead of quitting (Diffusion `WINDOW_SET_BUSY`).
    - When a solve finishes while the app is unfocused, call `app.dock.bounce("informational")`.
    - Set `app.dock.setBadge` to the number of failed runs or pending agent approvals (Monocode
      `macos.rs:114-116`). The Dock badge is OS chrome, not our UI, so the no-badge rule does not
      apply to it.

### Inspector: `components/common/UnitInput.tsx`, inspector PMs

12. **Scrubbable quantities.**
    - Make the unit text (or a leading icon) inside `UnitInput` a scrub handle with
      `cursor-ew-resize`.
    - Value = start + Δx × step, with **Shift ×10 and Alt ×0.1**. Diffusion lacks a fine modifier,
      and FEA needs one.
    - Use `requestPointerLock` so the drag doesn't stop at the screen edge.
    - Arrow keys step; Enter commits; Esc reverts to the value at focus.
    - Commit **one** session command on pointer-up, not one per move event, so a scrub is a single
      `history.undo` (Diffusion `text-field.tsx:198, 341-450`).
    - Step comes from the quantity's unit (`lib/quantity`), so callers can't pass one inconsistent
      with the unit.
13. **Inline property rows.**
    - Use a single row: a fixed-width label on the left (`w-20`, muted, truncated), then the field
      (Diffusion `control-group.tsx:29-33`). This replaces the `FieldLabel` stacked above the field.
    - Move `FieldDescription` hints into the label's tooltip, which removes grey subtext.
    - Add right-click Reset to default, disabled when the value is already the default
      (`offset-row.tsx:49-80`).
    - Show the unit inside the field, as we already do.

### Shell: `components/ui/resizable.tsx`, `components/ui/scroll-area.tsx`, `styles.css`

14. **Resize handles.** Give them a 6–8px invisible hit strip over a 1px `--line`. Show
    `--brand` on hover and while dragging, after a 150ms hover delay so passing over it doesn't
    flash. Double-click resets the width. Keep `role="separator"` with aria values (Diffusion
    `editor.tsx:261-268`, Monocode `Sidebar.tsx:3189-3203`).
15. **Scrollbars.** Replace `scrollbar-width: thin` with opencode's recipe (`scrollbar.css:16-79`):
    - an 8px track with a 2px transparent border, so the thumb reads as a 4px pill;
    - the thumb invisible until the container is hovered, then `--line-strong`, and `--text-faint`
      on hover or drag;
    - a 32px minimum thumb.
      Apply it in `scroll-area.tsx` too.
16. **Fade scroll edges.** Add a `.fade-edges` utility: a mask over the last 2rem at whichever end
    has more content. Use it on the StudyTree, ActivityDock list and palette results instead of
    hard cuts (Monocode `index.css:921-958`).
17. **The inspector's top border appears only once its content has scrolled** (Diffusion
    `control-scrollarea.tsx`). Do this in the PropertyManager scroll body.

### Command bar, palette, kbd, tooltips: `components/shell/CommandBar.tsx`, `components/palette/CommandPalette.tsx`, `components/ui/kbd.tsx`, `components/common/Tip.tsx`

18. **Command bar density** (Diffusion `toolbar.tsx:207-264`):
    - `rounded-xl p-1.5`, with `.float` for the surface.
    - Buttons are 28px; groups use `gap-1` inside and `gap-2` between, with a `min-h-5` 1px
      separator.
    - Active mode (for example an open PM) is shown by `text-foreground` versus `text-dim`, not by a
      filled background.
    - Skip the draggable six-slot docking until there is a real need.
19. **Kbd.** Make the key cap 16px tall, radius 3, on the `--press` fill, 11px tabular, at the label
    weight. In list rows and menus, show it only on hover or focus (opencode `keybind.css:24-80`,
    `titlebar.tsx:116-120`). In tooltips, put the shortcut after the label as dim text ("Run study
    ⌘R"), not in a cap (Diffusion `tooltip.tsx:72-75`).
20. **Tooltip timing.** Open the first tooltip after 500ms. Once one is open, later tooltips in the
    same group open instantly. Fade in over 120ms and out over 80ms (opencode `tooltip.css:15-38`).
21. **Palette.** 32px rows. The active row gets only the `--hover` fill, never brand blue. Use
    `min(100vw-32px, 640px)`. Open in 150ms from scale .98 and 8px.

### Motion and focus: `styles.css`

22. **Focus ring.** Change `:focus-visible` to `outline-offset: 2px`, as DESIGN asks; today it is
    1px. Inside clipped containers (title bar, full-width rows, the palette list) use
    `outline-offset: -2px` (opencode `titlebar.css:136-140`). Mouse clicks must not leave rings
    behind: this needs `:focus-visible` everywhere and no `:focus` styles.
23. **Popovers.** Animate only the content: 170ms `cubic-bezier(0.16,1,0.3,1)` from scale .96 and
    4px toward the anchor side (Monocode `index.css:3804-3832`). Keep the `.float` backdrop static
    so the blur doesn't repaint. Our `--ease-out (0.23,1,0.32,1)` is nearly the same as both repos'
    `(0.22,1,0.36,1)`, so leave it.
24. **Never flash a placeholder.** A tree or list whose data arrives within ~300ms renders nothing
    until then, matching our loading rule (Monocode `Sidebar.tsx:2693-2700`). A filter with no
    results shows one line.

### Guard rails (automation, not review comments)

- Add a test that every `-webkit-app-region`/`app-region` use goes through `[data-drag-region]`.
  Fail on raw `app-region` in components.
- Extend `test/no-raw-palette.test.ts` to reject `shadow-*` utilities inside dark-only selectors
  and in `.float`/`.dock`, so drop shadows can't creep back into dark mode.
- A test that `UnitInput` scrubbing emits exactly one session command per drag.
