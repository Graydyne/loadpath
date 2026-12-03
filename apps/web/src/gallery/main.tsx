import { _roots } from "@react-three/fiber"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useUi } from "../state/ui-store"
import { checkDesignRules, type Violation } from "./design-rules"
import { AREAS, ENTRIES, selectEntries } from "./registry"
import { whenSeeded } from "./seed"
import type { GalleryEntry } from "./types"

/**
 * The /states gallery (dev only; main.tsx never loads it in a production build).
 *   /states?area=verdict-run&id=…   index: each entry in both themes, side by side, in iframes
 *   /states?frame=1&id=…&theme=dark  one entry alone, for screenshots and the rule checks
 * In a frame, `window.loadpathGallery` exposes `ready` and `check()` to scripts/states.mjs.
 */
declare global {
  interface Window {
    loadpathGallery?: { ready: Promise<void>; check: () => Violation[] }
  }
}

const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

/** Every three.js canvas has rendered at least one frame (a scene mounts a frame after its DOM). */
const drawn = () =>
  [...document.querySelectorAll("canvas")].every((c) => {
    const root = _roots.get(c)
    return root === undefined || root.store.getState().gl.info.render.frame >= 1
  })

async function canvasesDrawn() {
  const t0 = performance.now()
  while (!drawn() && performance.now() - t0 < 10_000) await frames()
}

export function mountGallery() {
  const q = new URLSearchParams(location.search)
  const root = document.getElementById("root")
  if (!root) return
  if (q.get("frame") === "1") {
    const entry = ENTRIES.find((e) => e.id === q.get("id"))
    const theme = q.get("theme") === "light" ? "light" : "dark"
    useUi.getState().set({ theme })
    createRoot(root).render(<Frame entry={entry} />)
    return
  }
  createRoot(root).render(<Index area={q.get("area")} id={q.get("id")} />)
}

function Frame({ entry }: { entry: GalleryEntry | undefined }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ready = (async () => {
      await whenSeeded()
      await document.fonts.ready
      await frames()
      await canvasesDrawn()
      // Popups grow and fade in after their content changes: capture the end state, not a frame
      // of the motion. Looping animations (shimmer, spinners) never finish and are left running.
      const finite = document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
      await Promise.allSettled(finite.map((a) => a.finished))
      await frames()
    })()
    window.loadpathGallery = { ready, check: () => checkDesignRules(document.body) }
    void ready.then(() => {
      document.documentElement.dataset.galleryReady = "1"
      parent.postMessage(
        { galleryHeight: document.documentElement.scrollHeight, id: entry?.id },
        "*",
      )
    })
  }, [entry])
  if (!entry) return <p className="p-4 text-sm">No gallery entry with that id.</p>
  return (
    <TooltipProvider delay={0}>
      <div
        ref={ref}
        id="gallery-entry"
        className="p-4"
        style={{ width: entry.width === undefined ? undefined : entry.width + 32 }}
      >
        {entry.render()}
      </div>
      <Toaster position="bottom-right" />
    </TooltipProvider>
  )
}

function Index({ area, id }: { area: string | null; id: string | null }) {
  const shown = selectEntries(area, id)
  return (
    <main className="min-h-screen bg-app p-6 text-text">
      <h1 className="text-lg font-medium">States</h1>
      <p className="mt-1 text-sm">
        {shown.length} entries. Filter with ?area= ({AREAS.join(", ")}) or ?id=.
      </p>
      {AREAS.filter((a) => area === null || a === area).map((a) => {
        const list = shown.filter((e) => e.area === a)
        return (
          <section key={a} className="mt-8">
            <h2 className="text-base font-medium">
              {a}: {list.length === 0 ? "no entries yet" : `${list.length} entries`}
            </h2>
            {list.map((e) => (
              <Row key={e.id} entry={e} />
            ))}
          </section>
        )
      })}
    </main>
  )
}

function Row({ entry }: { entry: GalleryEntry }) {
  return (
    <div className="mt-4">
      <h3 className="text-sm">
        {entry.component}, {entry.state} <span className="text-dim">({entry.id})</span>
      </h3>
      <div className="mt-2 flex flex-wrap gap-3">
        <Framed id={entry.id} theme="dark" width={entry.width} />
        <Framed id={entry.id} theme="light" width={entry.width} />
      </div>
    </div>
  )
}

function Framed({ id, theme, width }: { id: string; theme: string; width: number | undefined }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(200)
  useEffect(() => {
    const on = (m: MessageEvent<{ galleryHeight?: number }>) => {
      if (m.source === ref.current?.contentWindow && m.data.galleryHeight)
        setHeight(m.data.galleryHeight)
    }
    addEventListener("message", on)
    return () => removeEventListener("message", on)
  }, [])
  return (
    // The frame is this dev server's own page; it needs its origin to load Vite's modules.
    // oxlint-disable-next-line react/iframe-missing-sandbox
    <iframe
      ref={ref}
      title={`${id} ${theme}`}
      loading="lazy"
      src={`/states?frame=1&id=${encodeURIComponent(id)}&theme=${theme}`}
      className="rounded-lg ring-1 ring-hairline-2"
      style={{ width: (width ?? 420) + 32, height }}
    />
  )
}
