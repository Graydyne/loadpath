import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Every floating surface (anchored to its trigger through Base UI's --transform-origin) opens and
// closes with the one `popover-motion` transition in styles.css: 180 ms in and 120 ms out on the
// motion tokens, none when opened from the keyboard, retargets when reopened mid-exit, fade only
// under reduced motion. shadcn's tw-animate keyframes (`animate-in`,
// `zoom-in-95`) used to give Select, Combobox and ContextMenu a different, restarting motion.
const UI = join(import.meta.dirname, "../src/components/ui")

/** The class strings in a component that anchor a surface to its trigger. */
const anchored = (src: string): string[] =>
  [...src.matchAll(/"[^"]*origin-\(--transform-origin\)[^"]*"/g)].map((m) => m[0])

describe("floating surfaces", () => {
  it("are found in the ui components", () => {
    const files = readdirSync(UI).filter((f) => f.endsWith(".tsx"))
    const all = files.flatMap((f) => anchored(readFileSync(join(UI, f), "utf8")))
    // Combobox, ContextMenu, DropdownMenu, Popover and Tooltip.
    expect(all.length).toBeGreaterThanOrEqual(5)
  })

  it("all move with popover-motion, never tw-animate keyframes", () => {
    const wrong = readdirSync(UI)
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) =>
        anchored(readFileSync(join(UI, f), "utf8"))
          .filter((c) => !c.includes("popover-motion") || /\banimate-(in|out|none)\b/.test(c))
          .map(() => f),
      )
    expect(wrong).toEqual([])
  })
})
