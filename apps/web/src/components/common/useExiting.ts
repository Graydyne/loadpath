import { type RefObject, useEffect, useState } from "react"

/**
 * True from the render where `shown` turns false until the element's own exit transition has
 * finished (at once when there is none, as under reduced motion). Render content on
 * `shown || exiting`, so a fading box keeps what it says until it is gone.
 */
export function useExiting(shown: boolean, ref: RefObject<Element | null>): boolean {
  const [was, setWas] = useState(shown)
  const [exiting, setExiting] = useState(false)
  // Set while rendering, not in an effect: the render that hides the box already holds its content.
  if (was !== shown) {
    setWas(shown)
    setExiting(!shown)
  }
  useEffect(() => {
    const el = ref.current
    if (!exiting) return
    if (el === null) {
      setExiting(false)
      return
    }
    let live = true
    // Reading the animations flushes style, so the transition the hide just started is among them.
    void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => {
      if (live) setExiting(false)
    })
    return () => {
      live = false
    }
  }, [exiting, ref])
  return exiting
}
