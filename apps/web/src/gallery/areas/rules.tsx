import { useEffect, type ReactNode } from "react"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import type { RuleId } from "../design-rules"
import type { GalleryEntry } from "../types"

/*
 * Planted fixtures: one small piece of markup per design rule that breaks exactly that rule. Each
 * sits in `data-planted="<rule>"`; `checkDesignRules` swallows the rule's own violation there and
 * reports `planted-missed` when the rule does not fire, so a rule that stops working (or was
 * declared and never written) fails the gallery run. The Record makes a new rule without a fixture
 * a type error.
 */

function Planted({ rule, children }: { rule: RuleId; children: ReactNode }) {
  return (
    <div data-planted={rule} className="flex w-[360px] flex-col items-start gap-1 text-sm">
      {children}
    </div>
  )
}

/** Locks the frame's own page, as the workspace's body rule once did on every route (audit #1). */
function LockedPage() {
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = before
    }
  }, [])
  return <div className="h-[2400px] w-10">A page taller than the window.</div>
}

/** A sparkle drawn without the icon module (which refuses it), the way a stray import would. */
const plantSparkle = (el: HTMLSpanElement | null) => {
  if (!el || el.firstChild) return
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("class", "lucide-sparkles")
  svg.setAttribute("width", "16")
  svg.setAttribute("height", "16")
  el.append(svg)
}

const PLANTED: Record<Exclude<RuleId, "planted-missed">, () => ReactNode> = {
  "no-eyebrows": () => (
    <>
      <p className="text-xs tracking-widest uppercase">Fixtures</p>
      <h3 className="text-base font-medium">Fixed-1</h3>
    </>
  ),
  "no-badges": () => <span className="rounded-full bg-hover px-2 py-0.5 text-xs">Trusted</span>,
  "no-label-above-value": () => (
    <div className="flex flex-col">
      <p className="text-xs text-dim">Safety factor</p>
      <p className="text-xs">1.44</p>
    </div>
  ),
  "no-subtext": () => (
    <div className="flex flex-col">
      <p className="text-xs">1.44</p>
      <p className="text-xs text-dim">of 2 target</p>
    </div>
  ),
  "one-accent-only-fail": () => (
    <div data-gallery-card className="flex items-center gap-2">
      <span className="inline-block size-3 rounded-full bg-warn" />
      Holds
    </div>
  ),
  "facts-wrap-whole": () => <p className="w-28">Weakest at the inside corner · 1.44 of 2</p>,
  "consistent-precision": () => (
    <p className="flex gap-2">
      <span>1.5</span>
      <span>2.25</span>
      <span>3</span>
    </p>
  ),
  "contrast-aa": () => <p style={{ color: "var(--panel)" }}>Hard to read</p>,
  "never-truncated": () => (
    <span data-never-truncate className="block w-10 truncate">
      Singularities
    </span>
  ),
  "names-cut-in-the-middle": () => (
    <span className="block w-32 truncate">SUP-4471-02_Mounting-Bracket_revC.step</span>
  ),
  "no-command-ids": () => <p>Claude ran support.add</p>,
  "page-scrolls": () => <LockedPage />,
  "tree-row-one-line": () => (
    <div role="tree" aria-label="Study">
      <div role="treeitem" aria-selected={false} className="w-28 text-sm">
        l-bracket.step (-no material-)
      </div>
    </div>
  ),
  "no-nested-boxes": () => (
    <div className="h-28 w-56 rounded-lg border border-hairline-2 p-3">
      <div className="h-16 rounded-md border border-hairline-2 p-2">Library</div>
    </div>
  ),
  "no-dim-after-label": () => (
    <p>
      <span>Material</span> <span className="text-dim">what the part is made of</span>
    </p>
  ),
  "no-e-notation": () => <p>Peak 1.25e6 MPa</p>,
  "thousands-grouped": () => <p>Length 1500 mm</p>,
  "no-raw-uri": () => <p>l-bracket?t=6&fillet=5</p>,
  "overlays-apart": () => (
    <div className="relative h-24 w-56">
      <div className="float absolute top-0 left-0 size-20 rounded-xl" />
      <div className="float absolute top-4 left-12 size-20 rounded-xl" />
    </div>
  ),
  "text-off-panels": () => (
    <div className="relative h-24 w-56">
      <div className="float absolute top-0 left-0 h-16 w-48 rounded-xl" />
      <p className="absolute top-14 left-3 text-xs">Selected: the top of the wall</p>
    </div>
  ),
  "panels-fit": () => (
    <div className="float h-12 w-48 rounded-xl">
      <div className="h-20" />
    </div>
  ),
  "text-in-its-box": () => (
    <div className="flex w-32 rounded-lg border border-input px-1 py-1">
      <span className="text-xs whitespace-nowrap">holes.mount.base_flange.counterbored</span>
    </div>
  ),
  // The founder's crop: the check mark laid over the row's padding, the label running under it.
  "menu-row-clear": () => (
    <div role="menu" aria-label="Planted" className="w-44 overflow-hidden rounded-lg p-1 ring-1">
      <div
        role="menuitemradio"
        aria-checked
        className="relative flex items-center gap-1.5 py-1 pr-8 pl-1.5 whitespace-nowrap"
      >
        <span data-slot="dropdown-menu-radio-item-indicator" className="absolute right-2 flex">
          <Icon name="check" size="md" />
        </span>
        Mouse: middle drag rotates
      </div>
    </div>
  ),
  "no-edge-accent": () => (
    <div data-gallery-card className="h-12 w-48 rounded-xl border-l-4 border-l-warn bg-panel" />
  ),
  "no-sparkles": () => <span ref={plantSparkle} className="inline-flex" />,
  "stable-slot": () => (
    <>
      {[0, 24].map((x) => (
        <div key={x} data-stable-slot="planted" className="relative h-7 w-40">
          <span data-stable-part="go" className="absolute top-0 h-7 w-12" style={{ left: x }}>
            Go
          </span>
        </div>
      ))}
    </>
  ),
  "one-filled-run": () => <Button size="sm">Run again</Button>,
  "icon-button-names-its-action": () => (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Undo added force 500 N on the top of the base, −Z (Claude)"
    >
      <Icon name="undo" size="md" />
    </Button>
  ),
}

export const entries: GalleryEntry[] = Object.entries(PLANTED).map(([rule, render]) => ({
  id: `planted-${rule}`,
  area: "rules",
  component: "design-rules",
  state: `planted: ${rule}`,
  render: () => <Planted rule={rule as RuleId}>{render()}</Planted>,
}))
