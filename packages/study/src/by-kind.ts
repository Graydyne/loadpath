import { Record as Rec, Struct } from "effect"

/** One value per kind of a list, keyed by the kind. */
export const byKind = <K extends string, V>(kinds: readonly K[], f: (kind: K) => V): Record<K, V> =>
  Rec.map(Struct.Record(kinds, null), (_, kind) => f(kind))
