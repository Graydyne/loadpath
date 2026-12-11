import {
  type AnalysisInputSchema,
  type AnalysisType,
  CRITERIA_KEYS,
  GOAL_OBJECTIVES,
  type Goal,
  type Objective,
  goalFor,
  goalText,
  objectiveOf,
  type AnalysisOf,
  type AnalysisTable,
  type StandardsInForce,
  companyMinimum,
  matchAnalysis,
  minimumWords,
  nonlinearOf,
  standardsLine,
  standardsTitle,
  stressCriteriaOf,
} from "@loadpath/contracts"
import { useState } from "react"
import { takesNonlinear } from "../../lib/analysis-kinds"
import { parseField } from "../../lib/quantity"
import { studyName } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { StandardsNotApplied } from "@/components/shell/SettingsDialog"
import { useFatigueForm } from "./FatigueSettings"
import { PropertiesPanel, Section, TextField } from "./PropertiesPanel"
import { Tip } from "@/components/common/Tip"
import {
  STUDY_TYPES,
  type TypeSetting,
  temperatureLimitOf,
  typeSettings,
} from "../../lib/analysis-kinds"
import { ANALYSIS_KIND } from "@loadpath/study"

const LENGTH = { dimension: "length", sign: "positive" } as const
type AnalysisInputJson = typeof AnalysisInputSchema.Encoded
const TEMPERATURE = { dimension: "temperature", sign: "any" } as const
/** A duration runs forward; a temperature may be below zero. */
const SETTING_SIGN = { temperature: "any", time: "positive" } as const

const NOT_FATIGUE = () => null
/** A fatigue study's settings, for its own fields; null for another type. */
const FATIGUE: AnalysisTable<AnalysisOf<"fatigue"> | null> = {
  static: NOT_FATIGUE,
  modal: NOT_FATIGUE,
  buckling: NOT_FATIGUE,
  thermal: NOT_FATIGUE,
  thermalStress: NOT_FATIGUE,
  transientThermal: NOT_FATIGUE,
  fatigue: (a) => a,
}

/**
 * The study's type: every type the app can show, one 28px row each, the chosen row lifted; a
 * type this build cannot solve yet is greyed and says so on hover.
 */
function TypeChoice({
  value,
  onChange,
}: {
  value: AnalysisType
  onChange: (t: AnalysisType) => void
}) {
  return (
    <Section title="Study type">
      <RadioGroup
        aria-label="Study type"
        value={value}
        onValueChange={(v) => {
          const t = STUDY_TYPES.find((x) => x.type === v)
          if (t?.available) onChange(t.type)
        }}
        className="gap-0"
      >
        {STUDY_TYPES.map((t) => (
          <Tip
            key={t.type}
            label={t.title}
            detail={t.available ? t.about : `${t.about} Not available in this build yet.`}
          >
            <label className="flex h-7 cursor-default items-center gap-2 rounded-md px-1.5 text-xs hover:bg-hover has-[[data-checked]]:bg-selected has-[[data-disabled]]:opacity-50">
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              <RadioGroupItem value={t.type} aria-label={t.title} disabled={!t.available} />
            </label>
          </Tip>
        ))}
      </RadioGroup>
    </Section>
  )
}
const NO_TARGETS = { targetSafetyFactor: null, maxDisplacement: null } as const
const NO_GOAL = "none"

/** "Minimise mass", "Maximise first natural frequency". */
const goalTitle = (goal: Goal): string => {
  const words = goalText(goal)
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/**
 * The design goal: no goal, or one quantity this type of study produces to minimise or maximise.
 * A goal at a point (displacement at a probe) is kept as it is unless another choice is made.
 */
function GoalChoice({
  objectives,
  value,
  onChange,
}: {
  objectives: readonly Objective[]
  value: Objective | null
  onChange: (o: Objective | null) => void
}) {
  return (
    <Section title="Goal">
      <RadioGroup
        aria-label="Design goal"
        value={value ?? NO_GOAL}
        onValueChange={(v) => onChange(objectives.find((o) => o === v) ?? null)}
        className="gap-0"
      >
        {[null, ...objectives].map((o) => {
          const title = o === null ? "No goal" : goalTitle(goalFor(o))
          return (
            <label
              key={o ?? NO_GOAL}
              className="flex h-7 cursor-default items-center gap-2 rounded-md px-1.5 text-xs hover:bg-hover has-[[data-checked]]:bg-selected"
            >
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <RadioGroupItem value={o ?? NO_GOAL} aria-label={title} />
            </label>
          )
        })}
      </RadioGroup>
    </Section>
  )
}

/** One switch of the Nonlinear section, its label clickable. */
function Option({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="flex h-7 cursor-default items-center gap-2 px-1.5 text-xs has-disabled:opacity-60">
      <Checkbox checked={checked} disabled={disabled === true} onCheckedChange={onChange} />
      <span className="min-w-0 flex-1">{label}</span>
    </label>
  )
}

/** "5" for 0.05: a plastic strain limit as the percent field shows it. */
const percentText = (fraction: number | undefined | null): string =>
  fraction === undefined || fraction === null ? "" : String(Math.round(fraction * 1e6) / 1e4)

/**
 * The one line naming the company standards: with the minimum the study is judged by while it
 * sets no target of its own. Null when no standards file was found.
 */
const standardsWords = (
  inForce: StandardsInForce,
  type: StudySnapshot["analysis"]["type"],
  ownTarget: boolean,
): string | null => {
  if (inForce.state !== "applied") return standardsLine(inForce)
  const min = companyMinimum(inForce.rules, type)
  return min === null || ownTarget
    ? standardsLine(inForce)
    : `${standardsTitle(inForce.stamp)} apply: safety factor ${minimumWords(min)} unless you set a target.`
}

/**
 * Study name, the targets the verdict judges against, and the design goal each new version of
 * the part is ranked by. A target that is not set is a button that adds it; study.set cannot
 * clear a target, so a set one has no remove control.
 */
export function StudyPanel({ snap }: { snap: StudySnapshot }) {
  const s = stressCriteriaOf(snap.analysis) ?? NO_TARGETS
  // The type chosen here; its criteria and settings show, and OK sends it with them.
  const [type, setType] = useState<AnalysisType>(snap.analysis.type)
  const judges = CRITERIA_KEYS[type]
  // A stress study's safety factor and displacement; a fatigue study's own fields set its factor.
  const stress = judges.includes("maxDisplacement")
  const settled = type === snap.analysis.type ? snap.analysis : ANALYSIS_KIND[type].defaults
  const settings = typeSettings(settled)
  const [settingText, setSettingText] = useState<Readonly<Record<string, string>>>({})
  const settingValue = (k: TypeSetting) => settingText[k.key] ?? k.value
  const settingsOk = settings.every(
    (k) =>
      parseField(settingValue(k), { dimension: k.dimension, sign: SETTING_SIGN[k.dimension] }).ok,
  )
  const heatLimit = temperatureLimitOf(snap.analysis)
  const [hasHeatLimit, setHasHeatLimit] = useState(heatLimit !== null)
  const [heat, setHeat] = useState(heatLimit?.text ?? "85 °C")
  const heatParsed = parseField(heat, TEMPERATURE)
  const heatOk = !judges.includes("maxTemperature") || !hasHeatLimit || heatParsed.ok
  const current = snap.analysis.goal ?? null
  const [name, setName] = useState(studyName(snap))
  const [hasTarget, setHasTarget] = useState(s.targetSafetyFactor !== null)
  const inForce = snap.standards.inForce
  const companyMin = inForce.state === "applied" ? companyMinimum(inForce.rules, type) : null
  const [target, setTarget] = useState(String(s.targetSafetyFactor ?? companyMin ?? 2))
  const [hasDisp, setHasDisp] = useState(s.maxDisplacement !== null)
  const [disp, setDisp] = useState(s.maxDisplacement?.text ?? "0.5 mm")
  const [objective, setObjective] = useState(current === null ? null : objectiveOf(current))
  // A static study's nonlinear options (PRD H10): each a study.set switch, sent with OK.
  const nonlinear = nonlinearOf(snap.analysis)
  const ownLimit = stressCriteriaOf(snap.analysis)?.maxPlasticStrain
  const nonlinearShown = takesNonlinear(settled)
  const [plasticity, setPlasticity] = useState(nonlinear?.plasticity ?? false)
  const [large, setLarge] = useState(nonlinear?.largeDeformation ?? false)
  const [unload, setUnload] = useState(nonlinear?.unload ?? false)
  const [strainLimit, setStrainLimit] = useState(percentText(ownLimit))
  const limitPct = Number(strainLimit)
  const limitOk =
    !plasticity ||
    strainLimit.trim() === "" ||
    (Number.isFinite(limitPct) && limitPct > 0 && limitPct < 100)
  const fatigue = useFatigueForm(matchAnalysis(settled, FATIGUE))
  const close = useUi((st) => st.closeEditor)
  const setOpen = useUi((st) => st.setOpen)
  const line = standardsWords(inForce, type, hasTarget)
  const t = Number(target)
  const targetOk = !hasTarget || (target.trim() !== "" && Number.isFinite(t) && t >= 1)
  const dispParsed = parseField(disp, LENGTH)
  const dispOk = !hasDisp || dispParsed.ok
  const fatigueOk = fatigue === null || fatigue.valid
  const ok = async () => {
    if (!targetOk || !dispOk || !heatOk || !settingsOk || !fatigueOk || !limitOk) return null
    const changed = settings.filter((k) => settingValue(k) !== k.value)
    const nonlinearChanged =
      nonlinearShown &&
      (plasticity !== (nonlinear?.plasticity ?? false) ||
        large !== (nonlinear?.largeDeformation ?? false) ||
        (plasticity && unload) !== (nonlinear?.unload ?? false))
    const switches = nonlinearChanged
      ? { plasticity, largeDeformation: large, unload: plasticity && unload }
      : {}
    const analysis =
      type === snap.analysis.type && changed.length === 0 && !nonlinearChanged
        ? {}
        : {
            analysis: {
              type,
              ...Object.fromEntries(changed.map((k) => [k.key, settingValue(k).trim()])),
              ...switches,
            } as AnalysisInputJson,
          }
    const limitText = strainLimit.trim()
    const set = {
      cmd: "study.set" as const,
      ...(name.trim() && name.trim() !== studyName(snap) ? { name: name.trim() } : {}),
      ...analysis,
      ...(stress && hasTarget ? { targetSafetyFactor: t } : {}),
      ...(stress && hasDisp && dispParsed.ok ? { maxDisplacement: dispParsed.text } : {}),
      ...(judges.includes("maxTemperature") && hasHeatLimit && heatParsed.ok
        ? { maxTemperature: heatParsed.text }
        : {}),
      ...(nonlinearShown && plasticity && limitText !== percentText(ownLimit)
        ? { maxPlasticStrain: limitText === "" ? null : limitPct / 100 }
        : {}),
      ...fatigue?.set,
    }
    const was = current === null ? null : objectiveOf(current)
    if (objective === was) return exec(set, { quiet: true })
    const goal = objective === null ? null : goalFor(objective)
    // One step to undo: the targets and the goal together.
    return exec(
      { cmd: "study.apply", commands: [set, { cmd: "study.goal", goal }] },
      { quiet: true },
    )
  }
  return (
    <PropertiesPanel
      icon="targets"
      title="Study"
      about="The study's type, what the part must survive, and what each new version of it is ranked by."
      okDisabled={!targetOk || !dispOk || !heatOk || !settingsOk || !fatigueOk || !limitOk}
      okReason="Fix the targets."
      onOk={ok}
      onCancel={close}
    >
      <TextField label="Study name" value={name} onChange={setName} />
      <TypeChoice value={type} onChange={setType} />
      {settings.map((k) => (
        <UnitInput
          key={`${type}-${k.key}`}
          label={k.label}
          help={k.help}
          kind={{ dimension: k.dimension, sign: SETTING_SIGN[k.dimension] }}
          value={settingValue(k)}
          onChange={(v) => setSettingText((was) => ({ ...was, [k.key]: v }))}
        />
      ))}
      {inForce.state === "error" ? (
        <StandardsNotApplied inForce={inForce} />
      ) : line === null ? null : (
        <Button
          size="sm"
          variant="link"
          className="h-auto self-start p-0 text-left text-pretty whitespace-normal text-foreground"
          onClick={() => setOpen("settings", true)}
        >
          {line}
        </Button>
      )}
      {stress && (
        <div className="flex flex-col gap-2">
          {hasTarget ? (
            <TextField
              mono
              label="Safety factor"
              value={target}
              onChange={setTarget}
              error={targetOk ? null : "Use 1 or more; 2 is common."}
            />
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setHasTarget(true)}
            >
              <Icon name="plus" size="sm" data-icon="inline-start" /> Add a safety factor target
            </Button>
          )}
          {hasDisp ? (
            <UnitInput
              label="Max displacement"
              help="Largest allowed movement anywhere on the part."
              kind={LENGTH}
              value={disp}
              onChange={setDisp}
            />
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setHasDisp(true)}
            >
              <Icon name="plus" size="sm" data-icon="inline-start" /> Add a displacement limit
            </Button>
          )}
        </div>
      )}
      {judges.includes("maxTemperature") ? (
        hasHeatLimit ? (
          <UnitInput
            label="Max temperature"
            help="The hottest any point may get; the verdict fails above it."
            kind={TEMPERATURE}
            value={heat}
            onChange={setHeat}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setHasHeatLimit(true)}
          >
            <Icon name="plus" size="sm" data-icon="inline-start" /> Add a temperature limit
          </Button>
        )
      ) : null}
      {nonlinearShown && (
        <Section title="Nonlinear">
          <Option
            label="Material yields (plasticity)"
            checked={plasticity}
            onChange={(on) => {
              setPlasticity(on)
              if (!on) setUnload(false)
            }}
          />
          <Option label="Large deformation" checked={large} onChange={setLarge} />
          <Option
            label={plasticity ? "Unload afterwards" : "Unload afterwards (needs plasticity)"}
            checked={plasticity && unload}
            disabled={!plasticity}
            onChange={setUnload}
          />
          {plasticity && (
            <TextField
              mono
              label="Max plastic strain, %"
              value={strainLimit}
              placeholder="Default"
              onChange={setStrainLimit}
              error={
                limitOk
                  ? null
                  : "Use a percent above 0 and below 100; empty is 5%, or half the elongation at break when that is less."
              }
            />
          )}
        </Section>
      )}
      {fatigue?.node}
      <GoalChoice objectives={GOAL_OBJECTIVES[type]} value={objective} onChange={setObjective} />
    </PropertiesPanel>
  )
}
