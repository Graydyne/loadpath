// Stands in for @loadpath/viewport/headless inside the server: the same module, with renderImage
// keeping the options it was given (globalThis.heroRenders) before drawing as usual.
import {
  type RenderOptions,
  renderImage as real,
} from "../../../../packages/viewport/src/headless/index.ts"
export * from "../../../../packages/viewport/src/headless/index.ts"

export function renderImage(o: RenderOptions) {
  const g = globalThis as { heroRenders?: RenderOptions[] }
  ;(g.heroRenders ??= []).push(o)
  return real(o)
}
