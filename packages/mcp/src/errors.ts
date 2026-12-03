import type { LoadpathError } from "@loadpath/contracts"

/**
 * What a backend answers for one command. Errors the MCP layer raises itself (bad tool
 * arguments, the bridge to the app) use the same closed LoadpathErrorCode union as every other
 * Loadpath error.
 */
export type BackendResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: LoadpathError }
