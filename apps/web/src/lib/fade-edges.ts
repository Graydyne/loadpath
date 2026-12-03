/**
 * Scroll lists fade at whichever end hides content, instead of cutting rows off (Monocode
 * index.css:921-958). `fadeEdges` is a ref callback: it marks the element with `data-fade-top` and
 * `data-fade-bottom` and keeps them current on scroll and resize; `FADE_EDGES` draws the masks.
 * Calling it again on the same element only re-measures, so an inline ref may call it every commit.
 */
export const FADE_EDGES =
  "data-[fade-top=true]:mask-t-from-[calc(100%-2rem)] data-[fade-bottom=true]:mask-b-from-[calc(100%-2rem)]"

const attached = new WeakSet<HTMLElement>()

const sync = (el: HTMLElement) => {
  const top = el.scrollTop > 1
  const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 1
  if (el.dataset.fadeTop !== String(top)) el.dataset.fadeTop = String(top)
  if (el.dataset.fadeBottom !== String(bottom)) el.dataset.fadeBottom = String(bottom)
}

export function fadeEdges(el: HTMLElement | null) {
  if (el === null) return
  if (!attached.has(el)) {
    attached.add(el)
    el.addEventListener("scroll", () => sync(el), { passive: true })
    const resized = new ResizeObserver(() => sync(el))
    resized.observe(el)
    for (const child of el.children) resized.observe(child)
  }
  sync(el)
}
