// The README's "Download for macOS" button, as two SVGs in Loadpath's own primary-button style:
// docs/images/download-macos-dark.svg (for a dark page: the app's dark-theme primary, light on
// dark) and download-macos-light.svg. A README image can't load web fonts, so the label uses the
// reader's system sans-serif, held to one width with textLength so every font fits the button.
// Run it with `npm run download-button` after changing the look.
import { writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const OUT = fileURLToPath(new URL("../../images/", import.meta.url))

// The app's primary button colours (apps/web styles, as src/link/link.css maps them).
const LOOKS = {
  dark: { fill: "#f4f4f5", ink: "#0b0b0d" },
  light: { fill: "#0b0b0d", ink: "#fafafa" },
}

const LABEL = "Download for macOS"
const W = 212
const H = 44
const PAD = 20
const ICON = 16
const GAP = 10
const TEXT = W - PAD * 2 - ICON - GAP

const svg = ({
  fill,
  ink,
}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Download Loadpath for macOS">
  <rect width="${W}" height="${H}" rx="10" fill="${fill}"/>
  <g transform="translate(${PAD} ${(H - ICON) / 2}) scale(${ICON / 24})" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <path d="M7 10l5 5 5-5"/>
    <path d="M12 15V3"/>
  </g>
  <text x="${PAD + ICON + GAP}" y="${H / 2}" dominant-baseline="central" textLength="${TEXT}" lengthAdjust="spacing" fill="${ink}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif" font-size="15" font-weight="600">${LABEL}</text>
</svg>
`

for (const [theme, look] of Object.entries(LOOKS)) {
  const path = `${OUT}download-macos-${theme}.svg`
  writeFileSync(path, svg(look))
  process.stdout.write(`${path}\n`)
}
