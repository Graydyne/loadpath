import { Layer } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { ProcessLayer } from "./process.ts"
import { type ToolPaths, Tools } from "./resolve.ts"

/** What running a native tool needs: where the tools are, and a process spawner. */
export type ToolServices = Tools | ChildProcessSpawner.ChildProcessSpawner

/** The given tool paths with the Node spawner: what a host provides to the mesher and solver. */
export const toolsLayer = (paths: ToolPaths): Layer.Layer<ToolServices> =>
  Layer.merge(Tools.layerOf(paths), ProcessLayer)

/** Tools found on this machine (resolveTools()) with the Node spawner. */
export const ToolsLive: Layer.Layer<ToolServices> = Layer.merge(Tools.layer, ProcessLayer)
