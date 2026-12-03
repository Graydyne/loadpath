#!/usr/bin/env node
// The workspace packages ship TypeScript source; tsx loads it at runtime.
import { register } from "tsx/esm/api"

register()
const { main } = await import("../src/main.ts")
process.exitCode = await main(process.argv.slice(2))
