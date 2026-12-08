import {
  type Author,
  type GeometryIndex,
  type LoadpathError,
  type MutatingCommand,
  decodeCommand,
  isMutating,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type Applied, type Study, applyCommand, emptyStudy, importGeometry } from "../src"
import { bracket, human } from "./fixtures"

const AT = new Date("2026-12-02T12:00:00.000Z")

/** A JSON command decoded as the server would; a test bug when it is not a setup command. */
export const mutatingCommand = (json: unknown): MutatingCommand => {
  const command = Result.getOrThrow(decodeCommand(json))
  if (!isMutating(command)) throw new Error(`${command.cmd} is not a setup command`)
  return command
}

/** Decode a JSON command exactly as the server would, then apply it. */
export const tryApply = (
  study: Study,
  json: unknown,
  author: Author = human,
): Result.Result<Applied, LoadpathError> =>
  Result.flatMap(decodeCommand(json), (command) => {
    if (!isMutating(command) || command.cmd === "geometry.import") {
      throw new Error(`${command.cmd} is not handled by applyCommand`)
    }
    return applyCommand(study, command, author, AT)
  })

export const apply = (study: Study, json: unknown, author: Author = human): Applied => {
  const result = tryApply(study, json, author)
  if (Result.isFailure(result)) throw new Error(`${result.failure.message} | ${result.failure.fix}`)
  return result.success
}

export const applyAll = (
  study: Study,
  commands: readonly unknown[],
  author: Author = human,
): Study => commands.reduce<Study>((s, c) => apply(s, c, author).study, study)

export const withGeometry = (index: GeometryIndex = bracket(), study: Study = emptyStudy): Study =>
  importGeometry(study, { cmd: "geometry.import", path: "bracket.step" }, index, human, AT).study

export const expectFailure = <A>(result: Result.Result<A, LoadpathError>): LoadpathError => {
  if (Result.isSuccess(result)) throw new Error("expected a failure")
  return result.failure
}

/** A complete, valid bracket study (scenario 1). */
export const bracketStudy = (): Study =>
  applyAll(withGeometry(), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole" } } },
    { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  ])
