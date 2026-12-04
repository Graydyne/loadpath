// Films social.html (served by npm run dev) to docs/images/social-preview.png at 1280 × 640.
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const url = process.argv[2] ?? "http://127.0.0.1:5199/social.html"
const out = fileURLToPath(new URL("../../images/social-preview.png", import.meta.url))
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } })
  await page.goto(url)
  await page.waitForSelector(".social__part")
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  await page.locator(".social").screenshot({ path: out })
  process.stdout.write(`${out}\n`)
} finally {
  await browser.close()
}
