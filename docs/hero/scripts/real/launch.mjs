// Runs render.ts under the repo's tsx, with one resolve hook: the server's results.ts gets
// shim.ts for "@loadpath/viewport/headless", which records each render's inputs so render.ts can
// draw the same mesh and plot without the PNG's overlays (title, legend, callouts, triad).
import { registerHooks } from "node:module"

const shim = new URL("./shim.ts", import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "@loadpath/viewport/headless" &&
      context.parentURL?.endsWith("/apps/server/src/results.ts")
    )
      return { url: shim, shortCircuit: true }
    return next(specifier, context)
  },
})
const { register } = await import(
  new URL("../../../../apps/cli/node_modules/tsx/dist/esm/api/index.mjs", import.meta.url).href
)
register()
// `npm run render` draws the L-bracket demo; `npm run render:link` the robot arm link hero.
await import(process.argv[2] === "link" ? "./render-link.ts" : "./render.ts")
