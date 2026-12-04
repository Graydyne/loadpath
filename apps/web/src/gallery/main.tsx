import { _roots } from "@react-three/fiber"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useUi } from "../state/ui-store"
import { freezeClock } from "./clock"
import { checkDesignRules, type Violation } from "./design-rules"
import { type Box, contentBox, contentHeight, frameHeight, frameWidth } from "./frame-size"
import { createLoadQueue } from "./load-queue"
import { AREAS, ENTRIES, selectEntries } from "./registry"
import { whenSeeded } from "./seed"
import type { GalleryEntry } from "./types"

/**
 * The /states gallery (dev only; main.tsx never loads it in a production build).
 *   /states?area=verdict-run&id=…   index: each entry in both themes, side by side, in iframes
 *   /states?frame=1&id=…&theme=dark  one entry alone, for screenshots and the rule checks
 * In a frame, `window.loadpathGallery` exposes to scripts/states.mjs: `ready`, `check()` (the
 * design rules), `box()` (what to screenshot) and `height()` (how tall its frame on the index is).
 */
declare global {
  interface Window {
    loadpathGallery?: {
      ready: Promise<void>
      check: () => Violation[]
      box: () => Box
      height: () => number
    }
  }
}

/** Shimmer and spinners: animations that never finish. */
const looping = (a: Animation) => a.effect?.getComputedTiming().endTime === Infinity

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
  freezeClock()
  const q = new URLSearchParams(location.search)
  const root = document.getElementById("root")
  if (!root) return
  if (q.get("frame") === "1") {
    const entry = ENTRIES.find((e) => e.id === q.get("id"))
    const theme = q.get("theme") === "light" ? "light" : "dark"
    useUi.getState().setTheme(theme)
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
      // of the motion. Looping animations (shimmer, spinners) never finish: they stop at their
      // first frame, so two runs capture the same picture.
      const all = document.getAnimations()
      await Promise.allSettled(all.filter((a) => !looping(a)).map((a) => a.finished))
      for (const a of document.getAnimations().filter(looping)) {
        a.pause()
        a.currentTime = 0
      }
      await frames()
    })()
    const el = () => ref.current ?? document.body
    const height = () => (entry ? contentHeight(el(), frameWidth(entry)) : 0)
    window.loadpathGallery = {
      ready,
      check: () => checkDesignRules(document.body),
      box: () => contentBox(el()),
      height,
    }
    void ready.then(() => {
      document.documentElement.dataset.galleryReady = "1"
      parent.postMessage({ galleryHeight: height(), id: entry?.id }, "*")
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
        <Framed entry={entry} theme="dark" />
        <Framed entry={entry} theme="light" />
      </div>
    </div>
  )
}

/** Frames load a few at a time (load-queue.ts), nearest the viewport first. */
const frameLoads = createLoadQueue(4)
/** A frame that never reports ready gives its load slot back after this long. */
const SLOT_TIMEOUT_MS = 20_000

/**
 * One entry in one theme. It starts at the entry's recorded height and shows the entry's id until
 * the frame reports ready; it asks for a load slot only while it is within a screen of the
 * viewport, and gives it back if scrolled away before its turn.
 */
function Framed({ entry, theme }: { entry: GalleryEntry; theme: "dark" | "light" }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const release = useRef<(() => void) | null>(null)
  const [phase, setPhase] = useState<"waiting" | "loading" | "ready">("waiting")
  const [height, setHeight] = useState(() => frameHeight(entry.id))
  useEffect(() => {
    const el = box.current
    if (!el) return
    let started = false
    const near = new IntersectionObserver(
      ([e]) => {
        if (started) return
        if (e?.isIntersecting)
          release.current ??= frameLoads.request(() => {
            started = true
            setPhase("loading")
          })
        else {
          release.current?.()
          release.current = null
        }
      },
      { rootMargin: "100% 0px" },
    )
    near.observe(el)
    return () => {
      near.disconnect()
      release.current?.()
    }
  }, [])
  useEffect(() => {
    if (phase !== "loading") return
    const timer = setTimeout(() => release.current?.(), SLOT_TIMEOUT_MS)
    const on = (m: MessageEvent<{ galleryHeight?: number }>) => {
      if (m.source !== frame.current?.contentWindow || !m.data.galleryHeight) return
      setHeight(m.data.galleryHeight)
      setPhase("ready")
      release.current?.()
    }
    addEventListener("message", on)
    return () => {
      clearTimeout(timer)
      removeEventListener("message", on)
    }
  }, [phase])
  return (
    <div
      ref={box}
      className="relative overflow-hidden rounded-lg ring-1 ring-hairline-2"
      style={{ width: frameWidth(entry), height }}
    >
      {phase !== "waiting" && (
        // The frame is this dev server's own page; it needs its origin to load Vite's modules.
        // oxlint-disable-next-line react/iframe-missing-sandbox
        <iframe
          ref={frame}
          title={`${entry.id} ${theme}`}
          src={`/states?frame=1&id=${encodeURIComponent(entry.id)}&theme=${theme}`}
          className="block size-full border-0"
        />
      )}
      {phase !== "ready" && (
        <div className="absolute inset-0 grid place-items-center bg-app text-sm">{entry.id}</div>
      )}
    </div>
  )
}
