/*
 * Writes packages/viewport/src/tokens.css (the viewport's CSS variables, imported by
 * apps/web/src/styles.css) from VIEWPORT_TOKENS in src/tokens.ts:
 *
 *   node packages/viewport/scripts/generate-tokens.ts
 *
 * test/tokens.test.ts fails while the committed file differs from what this writes.
 */

import { writeFileSync } from "node:fs"
// Relative path: this script runs under plain Node, outside any workspace package.
import { viewportTokensCss } from "../src/tokens.ts"

writeFileSync(new URL("../src/tokens.css", import.meta.url), viewportTokensCss())
