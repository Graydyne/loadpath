/*
 * A dependency a build may leave out (playwright-core is not shipped with the app's `loadpath`
 * command). Loading one through `importOptional` turns "not installed" into a typed MissingModule
 * the caller maps to a plain refusal; any other failure while loading it stays an error.
 */

/** The module is not installed beside this build. */
export class MissingModule extends Error {
  constructor(readonly specifier: string) {
    super(`The ${specifier} module is not installed with this copy of Loadpath.`)
    this.name = "MissingModule"
  }
}

/** Node's "cannot find" for `specifier` itself, not for a module it imports. */
const isNotFound = (error: unknown, specifier: string): boolean =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ERR_MODULE_NOT_FOUND" || error.code === "MODULE_NOT_FOUND") &&
  error.message.includes(`'${specifier}'`)

/**
 * `load` is `() => import(specifier)`, written out at the call site so bundlers see the import.
 * Rejects with MissingModule when the module is absent.
 */
export const importOptional = async <T>(specifier: string, load: () => Promise<T>): Promise<T> => {
  try {
    return await load()
  } catch (error) {
    throw isNotFound(error, specifier) ? new MissingModule(specifier) : error
  }
}
