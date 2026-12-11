import {
  type AnalysisOf,
  type Cycle,
  MEAN_STRESS_MODELS,
  MEAN_STRESS_WORDS,
  type MeanStressModel,
  RELIABILITIES,
  type Reliability,
  STRESS_MEASURES,
  type StressMeasure,
  SURFACES,
  SURFACE_WORDS,
  type Surface,
  formatNumber,
  parseCycles,
} from "@loadpath/contracts"
import { ANALYSIS_KIND } from "@loadpath/study"
import { Result } from "effect"
import { type ReactNode, useState } from "react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Section, TextField } from "./PropertiesPanel"

/*
 * A fatigue study's settings in the Targets panel: how the load is cycled, the cycles it must
 * last, the fatigue safety factor it must keep, the surface, survival, mean-stress line and the
 * stress measure. A load spectrum is set by command (study.set blocks); the panel names it.
 */

type CycleKind = Cycle["kind"]
const CYCLE_KINDS = ["reversed", "zeroBased", "ratio"] as const satisfies readonly CycleKind[]
const CYCLE_LABEL: { readonly [K in CycleKind]: string } = {
  reversed: "Reverses",
  zeroBased: "From zero",
  ratio: "Ratio",
}
const MEASURE_LABEL: { readonly [K in StressMeasure]: string } = {
  signedVonMises: "Signed von Mises",
  maxPrincipal: "Largest principal",
}

/** One choice of a few, as a row of toggles. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  words,
  onChange,
}: {
  label: string
  options: readonly T[]
  value: T
  words: (o: T) => string
  onChange: (v: T) => void
}) {
  return (
    <Section title={label}>
      <ToggleGroup
        aria-label={label}
        variant="outline"
        size="sm"
        className="w-full flex-wrap *:flex-1"
        value={[String(value)]}
        onValueChange={(v: string[]) => {
          const next = options.find((o) => String(o) === v[0])
          if (next !== undefined) onChange(next)
        }}
      >
        {options.map((o) => (
          <ToggleGroupItem key={String(o)} value={String(o)}>
            {words(o)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Section>
  )
}

/** What the form adds to study.set, or null while a field is not valid. */
export interface FatigueForm {
  readonly node: ReactNode
  readonly valid: boolean
  readonly set: Record<string, unknown>
}

/**
 * The form's state and fields for a fatigue study's settings; null for another type. Called on
 * every render (hooks), it starts from the type's defaults when the study is not a fatigue one.
 */
export function useFatigueForm(study: AnalysisOf<"fatigue"> | null): FatigueForm | null {
  const a = study ?? ANALYSIS_KIND.fatigue.defaults
  const [kind, setKind] = useState<CycleKind>(a.cycle.kind)
  const [ratio, setRatio] = useState(a.cycle.kind === "ratio" ? String(a.cycle.ratio) : "-0.5")
  const [life, setLife] = useState(a.criteria.minLife?.text ?? "1e6")
  const [target, setTarget] = useState(
    a.criteria.targetSafetyFactor === null ? "" : String(a.criteria.targetSafetyFactor),
  )
  const [surface, setSurface] = useState<Surface>(a.surface)
  const [reliability, setReliability] = useState<Reliability>(a.reliability)
  const [meanStress, setMeanStress] = useState<MeanStressModel>(a.meanStress)
  const [measure, setMeasure] = useState<StressMeasure>(a.measure)
  const r = Number(ratio)
  const ratioOk = kind !== "ratio" || (ratio.trim() !== "" && r >= -1 && r <= 0.95)
  const spectrum = a.blocks.length > 0
  const lifeOk = spectrum || life.trim() === "" || Result.isSuccess(parseCycles(life))
  const t = Number(target)
  const targetOk = target.trim() === "" || (Number.isFinite(t) && t >= 1)
  const cycle: Cycle = kind === "ratio" ? { kind, ratio: r } : { kind }
  if (study === null) return null
  return {
    valid: ratioOk && lifeOk && targetOk,
    set: {
      analysis: { type: "fatigue", cycle, surface, reliability, meanStress, measure },
      ...(spectrum || life.trim() === "" ? {} : { minLife: life.trim() }),
      ...(target.trim() === "" ? {} : { targetSafetyFactor: t }),
    },
    node: (
      <div className="flex flex-col gap-2">
        {spectrum ? (
          <p className="text-xs text-pretty">
            A load spectrum of {a.blocks.length} blocks sets the cycles; change it with study.set.
          </p>
        ) : (
          <>
            <Choice
              label="Load cycle"
              options={CYCLE_KINDS}
              value={kind}
              words={(k) => CYCLE_LABEL[k]}
              onChange={setKind}
            />
            {kind === "ratio" && (
              <TextField
                mono
                label="Smallest over largest load"
                value={ratio}
                onChange={setRatio}
                error={ratioOk ? null : "Use −1 to 0.95."}
              />
            )}
            <TextField
              mono
              label="Cycles it must last"
              value={life}
              onChange={setLife}
              placeholder="1e6"
              error={lifeOk ? null : 'Write a whole number of cycles, e.g. "1e6" or "2 million".'}
            />
          </>
        )}
        <TextField
          mono
          label="Fatigue safety factor"
          value={target}
          onChange={setTarget}
          placeholder="1"
          error={targetOk ? null : "Use 1 or more."}
        />
        <Choice
          label="Surface"
          options={SURFACES}
          value={surface}
          words={(s) => SURFACE_WORDS[s]}
          onChange={setSurface}
        />
        <Choice
          label="Survival"
          options={RELIABILITIES}
          value={reliability}
          words={(v) => `${formatNumber(v * 100)}%`}
          onChange={setReliability}
        />
        <Choice
          label="Mean stress"
          options={MEAN_STRESS_MODELS}
          value={meanStress}
          words={(m) => MEAN_STRESS_WORDS[m]}
          onChange={setMeanStress}
        />
        <Choice
          label="Stress measure"
          options={STRESS_MEASURES}
          value={measure}
          words={(m) => MEASURE_LABEL[m]}
          onChange={setMeasure}
        />
      </div>
    ),
  }
}
