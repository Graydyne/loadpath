import { VersionSchema } from "@loadpath/contracts"
import desktop from "../../desktop/package.json" with { type: "json" }

/**
 * The app's version, stamped on runs, kept results and reports: the desktop package's, the one a
 * release bumps and electron-builder ships (esbuild inlines it into the app's main bundle).
 */
export const LOADPATH_VERSION = VersionSchema.make(desktop.version)
