import type { ExpectedLoad, ExpectedLoadKind } from "@loadpath/contracts"
import { FORCE_EXPECTED } from "./expected/force"
import { GRAVITY_EXPECTED } from "./expected/gravity"
import { PRESSURE_EXPECTED } from "./expected/pressure"
import type { ExpectedLoadEntry } from "./expected/types"

/** What each load a request can name means to the comparison, keyed by ExpectedLoadKind. */
export const EXPECTED_LOAD: { readonly [K in ExpectedLoadKind]: ExpectedLoadEntry<K> } = {
  force: FORCE_EXPECTED,
  pressure: PRESSURE_EXPECTED,
  gravity: GRAVITY_EXPECTED,
}

/** An expected load's entry, taking that load (each entry takes its own kind's). */
export const expectedEntry = (e: ExpectedLoad): ExpectedLoadEntry<ExpectedLoadKind> =>
  EXPECTED_LOAD[e.kind] as unknown as ExpectedLoadEntry<ExpectedLoadKind>
