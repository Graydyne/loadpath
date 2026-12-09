import {
  type CommandJson,
  type ContactKind,
  type ConnectionView,
  formatNumber,
} from "@loadpath/contracts"
import { bodyName } from "./material-target"

export type { ConnectionView } from "@loadpath/contracts"

/*
 * How the bodies of an assembly meet, as the tree says it: one line per pair, and the commands a
 * person can send from it. Every choice is a setup command an agent could send the same way.
 */

const KIND: { readonly [K in ContactKind]: string } = {
  bonded: "Bonded",
  free: "Free",
  contact: "Contact",
  shrinkFit: "Shrink fit",
}

const PROPOSED: { readonly [K in ContactKind]: string } = {
  bonded: "Proposed bond",
  free: "Proposed free",
  contact: "Proposed contact",
  shrinkFit: "Proposed press fit",
}

/** What a person picks to change a pair to, by kind. */
const CHOICE: { readonly [K in ContactKind]: string } = {
  bonded: "Bond",
  free: "Leave free",
  contact: "Set contact",
  shrinkFit: "Set press fit",
}

const proposedKind = (c: ConnectionView): ContactKind | null =>
  c.proposal?.cmd === "contact.set" ? c.proposal.kind : null

/** "Bonded: Steel block and the larger body", "Proposed bond: …", "Overlap: …". */
export function connectionLabel(c: ConnectionView): string {
  const pair = `${bodyName(c.between[0])} and ${c.between[1]}`
  const proposed = proposedKind(c)
  if (c.status === "unconfirmed" || c.status === "proposed")
    return proposed !== null
      ? `${PROPOSED[proposed]}: ${pair}`
      : `${c.shape === "overlap" ? "Overlap" : "Unconfirmed"}: ${pair}`
  return c.kind === null ? pair : `${KIND[c.kind]}: ${pair}`
}

/**
 * The Contact panel's description: for a bonded pair across a gap, how far apart the faces are
 * and that they are tied across it ("0.1 mm apart; the faces are tied across it."); otherwise
 * the pair's reason sentence.
 */
export function connectionDescription(c: ConnectionView): string {
  const solves = c.status === "set" || c.status === "default"
  const across = c.kind === null ? null : ACROSS_GAP[c.kind]
  if (solves && across !== null && c.distance > 0)
    return `${formatNumber(c.distance)} mm apart; ${across}.`
  return c.reason
}

/** What a kind does across a gap, said after the distance; null where the gap needs no words. */
const ACROSS_GAP: { readonly [K in ContactKind]: string | null } = {
  bonded: "the faces are tied across it",
  free: null,
  contact: null,
  shrinkFit: null,
}

export interface ConnectionChoice {
  readonly label: string
  readonly command: CommandJson
}

/** Confirm the proposal, set another kind that fits, or go back to the default. */
export function connectionChoices(c: ConnectionView): readonly ConnectionChoice[] {
  const confirm: ConnectionChoice[] =
    c.proposal === null ? [] : [{ label: "Confirm", command: c.proposal }]
  const others = c.fits
    .filter((k) => k !== proposedKind(c) && !(c.status === "set" && k === c.kind))
    .map((kind): ConnectionChoice => ({
      label: CHOICE[kind],
      command: { cmd: "contact.set", kind, between: [c.handles[0], c.handles[1]] },
    }))
  const reset: ConnectionChoice[] =
    c.item === null
      ? []
      : [{ label: "Reset to default", command: { cmd: "item.remove", id: c.item } }]
  return [...confirm, ...others, ...reset]
}

/** Every proposal at once, as one study.apply (one undo step); null when there is none. */
export function confirmAll(connections: readonly ConnectionView[]): CommandJson | null {
  const [first, ...rest] = connections.flatMap((c) =>
    c.proposal?.cmd === "contact.set" && c.status !== "set" ? [c.proposal] : [],
  )
  return first === undefined ? null : { cmd: "study.apply", commands: [first, ...rest] }
}
