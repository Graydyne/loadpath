import { runHost } from "@loadpath/tools"
import { main } from "./main.ts"

/*
 * The CLI as the desktop app ships it: apps/desktop bundles this file into
 * Resources/cli/lib/loadpath.mjs, and the app's launcher (Resources/cli/loadpath) runs it with the
 * app's own runtime. bin/loadpath.js is the same entry for a source checkout.
 */

// The root fiber: SIGINT, SIGTERM, SIGHUP (and stdin closing, for mcp) cancel the work first.
runHost((host) => main(process.argv.slice(2), host))
