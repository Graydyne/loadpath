import {
  BEAM_KIND,
  CONNECTOR_KIND,
  CONNECTOR_KINDS,
  CONTACT_KIND,
  CONTACT_KINDS,
  IDEALISE_KIND,
  type KindAvailability,
  LOAD_KIND,
  LOAD_KINDS,
  type LoadpathErrorOf,
  type MutatingCommand,
  SHELL_KIND,
  SUPPORT_KIND,
  SUPPORT_KINDS,
  THERMAL_KIND,
  THERMAL_KINDS,
  kindNotAvailable,
  loadpathError,
} from "@loadpath/contracts"
import type { Item } from "../model"

/*
 * Whether this build can apply a command's kind (contracts' per-kind `available`). Adding an
 * item of a kind it cannot is refused with KindNotAvailable; an item of one in a study written by
 * a newer build is a study.check error, so study.run refuses it too.
 */

export type KindCommand = Extract<
  MutatingCommand,
  {
    readonly cmd:
      | "support.add"
      | "load.add"
      | "contact.set"
      | "connector.add"
      | "thermal.add"
      | "shell.set"
      | "beam.set"
      | "body.idealise"
  }
>

const singleRefusal = (
  cmd: string,
  entry: KindAvailability,
): LoadpathErrorOf<"KindNotAvailable"> | null =>
  entry.available
    ? null
    : loadpathError(
        "KindNotAvailable",
        `This build cannot apply ${entry.noun} yet.`,
        `Leave out ${cmd} for now; a later Loadpath build adds it.`,
        { cmd },
      )

/** The availability of a command's kind. */
export const kindEntryOf = (command: KindCommand): KindAvailability => {
  switch (command.cmd) {
    case "support.add":
      return SUPPORT_KIND[command.kind]
    case "load.add":
      return LOAD_KIND[command.kind]
    case "contact.set":
      return CONTACT_KIND[command.kind]
    case "connector.add":
      return CONNECTOR_KIND[command.kind]
    case "thermal.add":
      return THERMAL_KIND[command.kind]
    case "shell.set":
      return SHELL_KIND
    case "beam.set":
      return BEAM_KIND
    case "body.idealise":
      return IDEALISE_KIND
  }
}

/** The refusal of a command whose kind this build cannot apply yet; null when it can. */
export const kindRefusal = (command: KindCommand): LoadpathErrorOf<"KindNotAvailable"> | null => {
  switch (command.cmd) {
    case "support.add":
      return SUPPORT_KIND[command.kind].available
        ? null
        : kindNotAvailable(command.cmd, command.kind, SUPPORT_KINDS, SUPPORT_KIND)
    case "load.add":
      return LOAD_KIND[command.kind].available
        ? null
        : kindNotAvailable(command.cmd, command.kind, LOAD_KINDS, LOAD_KIND)
    case "contact.set":
      return CONTACT_KIND[command.kind].available
        ? null
        : kindNotAvailable(command.cmd, command.kind, CONTACT_KINDS, CONTACT_KIND)
    case "connector.add":
      return CONNECTOR_KIND[command.kind].available
        ? null
        : kindNotAvailable(command.cmd, command.kind, CONNECTOR_KINDS, CONNECTOR_KIND)
    case "thermal.add":
      return THERMAL_KIND[command.kind].available
        ? null
        : kindNotAvailable(command.cmd, command.kind, THERMAL_KINDS, THERMAL_KIND)
    case "shell.set":
      return singleRefusal(command.cmd, SHELL_KIND)
    case "beam.set":
      return singleRefusal(command.cmd, BEAM_KIND)
    case "body.idealise":
      return singleRefusal(command.cmd, IDEALISE_KIND)
  }
}

/** The refusal of an item whose kind this build cannot apply; null when it can. */
export const itemRefusal = (item: Item): LoadpathErrorOf<"KindNotAvailable"> | null =>
  item.kind === "refine" ? null : kindRefusal(item.command)
