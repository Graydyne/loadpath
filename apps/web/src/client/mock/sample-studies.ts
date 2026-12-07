import {
  type Author,
  type CommandJson,
  SAMPLES,
  type SampleName,
  decodeCommand,
} from "@loadpath/contracts"
import { applyCommands, emptyStudy, importGeometry, serializeStudy } from "@loadpath/study"
import { Result } from "effect"
import { DEFAULT_BRACKET, buildBracket } from "./bracket"

/*
 * The in-browser demo opens every part as its stand-in bracket, so a sample's ready-to-run study
 * is set up here on the bracket's faces, the same way the shipped study sets up the real part.
 */

/** Setup commands as JSON, decoded like a study.apply's. */
type SetupJson = Extract<CommandJson, { cmd: "study.apply" }>["commands"]

/** The samples that ship a ready-to-run study. */
type SampleWithStudy = {
  [K in SampleName]: (typeof SAMPLES)[K]["study"] extends null ? never : K
}[SampleName]

const LOADPATH: Author = { kind: "human", name: "Loadpath" }
const AT = new Date("2026-01-01T00:00:00Z")

/**
 * Each preset, on the bracket: held at its bolt holes, the payload carried through the other hole
 * from a point out past the part (a remote load: a force and the torque of its reach).
 */
const PRESETS: Readonly<Record<SampleWithStudy, SetupJson>> = {
  "robot-arm-link": [
    { cmd: "material.assign", material: "al-6061-t6" },
    {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "hole", diameter: "6.5 mm" } },
      name: "Root joint bolts",
    },
    {
      cmd: "load.add",
      kind: "remote",
      target: { query: { kind: "hole", diameter: "8 mm" } },
      value: "100 N",
      direction: "-Z",
      point: [30, -100, 20],
      name: "Payload",
    },
    { cmd: "study.set", targetSafetyFactor: 2, name: "Robot arm link" },
  ],
}

/** The study file of a sample, as the demo's samples folder holds it. */
export const presetStudyText = (name: SampleWithStudy): string => {
  const step = SAMPLES[name].step
  const { index } = buildBracket(DEFAULT_BRACKET, 2)
  const part = { ...index, source: { ...index.source, kind: "step" as const, path: step } }
  const { study } = importGeometry(
    emptyStudy,
    { cmd: "geometry.import", path: step },
    part,
    LOADPATH,
    AT,
  )
  const decoded = decodeCommand({ cmd: "study.apply", commands: PRESETS[name] })
  if (Result.isFailure(decoded) || decoded.success.cmd !== "study.apply")
    throw new Error(`The demo preset for ${name} is not a setup.`)
  const applied = applyCommands(study, decoded.success.commands, LOADPATH, AT)
  if (Result.isFailure(applied))
    throw new Error(`The demo preset for ${name} fails: ${applied.failure.error.message}`)
  return serializeStudy(applied.success.study)
}

/** Every sample's study file, by file name. */
export const presetStudies = (): readonly (readonly [string, string])[] =>
  (Object.keys(PRESETS) as SampleWithStudy[]).map((name) => [
    SAMPLES[name].study,
    presetStudyText(name),
  ])
