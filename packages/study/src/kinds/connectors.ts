import type { ConnectorKind, ConnectorOf } from "@loadpath/contracts"
import { BOLT_STUDY } from "./connectors/bolt"
import { RIGID_STUDY } from "./connectors/rigid"
import { SPRING_STUDY } from "./connectors/spring"
import type { ConnectorStudy } from "./connectors/types"

/** A pin is spec 10's: its selector and words now, no plan until that build. */
const PIN_STUDY: ConnectorStudy<"pin"> = {
  label: "Pin",
  selectors: (c) => [c.holes],
  short: (_, on) => `Pin${on === "" ? "" : ` through ${on}`}`,
  loadsPart: () => false,
  plan: null,
}

/** What each connector kind means to the study, keyed by the contract's CONNECTOR_KINDS. */
export const CONNECTOR_STUDY: { readonly [K in ConnectorKind]: ConnectorStudy<K> } = {
  spring: SPRING_STUDY,
  rigid: RIGID_STUDY,
  bolt: BOLT_STUDY,
  pin: PIN_STUDY,
}

/** A connector command's entry, taking that command (each entry takes its own kind's). */
export const connectorStudyOf = <K extends ConnectorKind>(c: ConnectorOf<K>): ConnectorStudy<K> =>
  CONNECTOR_STUDY[c.kind as K]
