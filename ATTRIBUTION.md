# Attribution

Third-party design and code that Loadpath adapts or ships. Each is used under its licence; the
copyright notices are reproduced here as the licences require.

## Pascal Editor

- Source: https://github.com/pascalorg/editor, `packages/viewer/src/ui/theme.css` and the
  floating dock, view toolbar and panel patterns of the editor shell.
- Used in: `apps/web/src/styles.css` (the Graphite token hues, the `.float` and `.dock`
  surfaces) and the layout of `apps/web/src/components/shell` and `viewport/ViewToolbar.tsx`.
  Values were adapted, not copied file for file.
- Also adapted: the agent distribution of `packages/cli` (`pascal mcp setup <client>`), the
  `skills/` plugin layout (`.claude-plugin`, `.cursor-plugin`, `.mcp.json`) and the tool
  annotation justifications and policy tests of `plugin-evals/` and `scripts/`, rewritten as
  `loadpath mcp setup` (`apps/cli/src/mcp-clients.ts`), `skills/`,
  `packages/mcp/tool-annotations.json` and `packages/mcp/scripts/validate-skills.ts`.
- Licence: MIT, Copyright (c) 2026 Pascal Group Inc.

## CadQuery

- Source: https://github.com/CadQuery/cadquery, `cadquery/selectors.py` (string selector syntax).
- Adapted: the selector string grammar and its semantics (direction, index, type and boolean
  selectors), re-implemented in TypeScript in `packages/contracts/src/selector-grammar.ts` and
  `packages/study/src/face-expression.ts`. No code copied.
- Licence: Apache-2.0, copyright the CadQuery developers.

## loading-dev

- Source: https://loading.dev (npm `loading-dev`), the `Arc` spinner.
- Used in: `apps/web/src/components/ui/spinner.tsx`, the one loading indicator.
- Licence: MIT, Copyright (c) 2026 Jakub Krehel.

## opencode

- Source: https://github.com/anomalyco/opencode (commit `6e2ed79`), desktop and ui packages.
- Adapted: the hidden title bar and traffic-light placement (`apps/desktop/src/chrome.ts`), the
  drag-region rule (`apps/web/src/styles.css`), the dark ring-and-highlight elevation, the
  hover-reveal scrollbar and the tooltip timing. Values and patterns, rewritten for this code.
- Licence: MIT, copyright the opencode authors.

## Monocode

- Source: https://github.com/hardbeat920/monocode (commit `09d0443`).
- Adapted: the 78px traffic-light spacer, the 6 / 10 / 10% alpha state ramp, status in the tree
  row's icon slot and the running-word shimmer. Values and patterns, rewritten for this code.
- Licence: MIT, copyright the Monocode authors.

## Diffusion Studio editor

- Source: https://github.com/diffusionstudio/editor (commit `af570c1`).
- Values and patterns only, no code: the inline progress row, the scrubbable number field with
  modifiers, single-row inspector controls and hide-instead-of-quit during long work. Licence
  MPL-2.0; because no file was copied, none of Loadpath's files carry MPL terms.

## Geist and Geist Mono

- Source: https://github.com/vercel/geist-font release `v1.9.2` (`geist-font-v1.9.2.zip`, sha256
  `15f066d58dcb99fb10014a49913009fdaf41e464cfb8851a44b44e593c95d3d8`), the variable fonts
  `Geist[wght].ttf` and `GeistMono[wght].ttf`, unmodified.
- Shipped in: `packages/viewport/assets/fonts/` (renamed `Geist-Variable.ttf` and
  `GeistMono-Variable.ttf`), rasterised by `packages/viewport/scripts/gen-font.py` into the
  headless renderer's atlases in `packages/viewport/src/headless/generated/fonts.ts`. Vendored as
  TTF because the conda Pillow in `.tools/env` cannot read the WOFF2 files in `@fontsource`.
- Licence: SIL Open Font License 1.1, Copyright 2026 The Geist Project Authors; the full text is
  `packages/viewport/assets/fonts/OFL.txt`.

The MIT licence text: Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions: The above copyright notice and
this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
