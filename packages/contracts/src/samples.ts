import { Schema } from "effect"

/*
 * The sample parts Loadpath ships: a closed set, so a sample is never a relative path that only
 * resolves in the repo's examples folder. The server finds them in its bundled samples folder
 * (the repo's examples/ in development, the app's resources/samples when packaged) and copies
 * them into the study folder on open.
 */

/** A sample's files, by name in the bundled samples folder. */
export interface SampleFiles {
  /** What the person is offered: "or open the sample bracket". */
  readonly title: string
  /** The part. */
  readonly step: `${string}.step`
  /** A ready-to-run study of the part (it names the part by file name), or null: the part alone. */
  readonly study: `${string}.loadpath.json` | null
}

/** In the order the app offers them (File › Open sample): the default first. */
export const SAMPLES = {
  "robot-arm-link": {
    title: "robot arm link",
    step: "robot-arm-link.step",
    study: "robot-arm-link.loadpath.json",
  },
  "l-bracket": { title: "L-bracket", step: "l-bracket.step", study: null },
} as const satisfies Readonly<Record<string, SampleFiles>>

export type SampleName = keyof typeof SAMPLES

export const SAMPLE_NAMES = Object.keys(SAMPLES) as readonly SampleName[]

/** The sample the app offers first ("or open the sample ..."), first in SAMPLES. */
export const DEFAULT_SAMPLE: SampleName = "robot-arm-link"

export const SampleNameSchema = Schema.Literals(SAMPLE_NAMES as [SampleName, ...SampleName[]])

/** Every file the samples folder must hold, so packaging ships them all. */
export const sampleFiles = (): readonly string[] =>
  SAMPLE_NAMES.flatMap((name) => {
    const { step, study } = SAMPLES[name] as SampleFiles
    return study === null ? [step] : [step, study]
  })
