#!/usr/bin/env node
// The workspace packages ship TypeScript source; tsx loads it at runtime.
import { register } from "tsx/esm/api"

register()
const { main } = await import("../src/main.ts")
const { runHost } = await import("@loadpath/tools")
// The root fiber: SIGINT, SIGTERM, SIGHUP (and stdin closing, for mcp) cancel the work first.
runHost((host) => main(process.argv.slice(2), host))
