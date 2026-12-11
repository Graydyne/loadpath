import { useState } from "react"
import { UnitInput } from "@/components/common/UnitInput"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { type MaterialNeed, allowedMaterialIds } from "@loadpath/study"
import {
  type CompanyMaterial,
  companyMaterialCommand,
  formatNumber,
  isMaterialId,
  type LibraryMaterial,
  MATERIAL_FAMILIES,
  materialLibrary,
  type MaterialProperties,
  searchMaterials,
  type StrengthBasis,
} from "@loadpath/contracts"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { materialRefusal } from "@/lib/material-refusal"
import { bodyChoices, materialTarget } from "@/lib/material-target"
import { parseField } from "@/lib/quantity"
import { geometryName } from "@/lib/study-view"
import type { StudySnapshot } from "@/protocol"
import { exec } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { PropertiesPanel, TextField } from "./PropertiesPanel"
import { Tip } from "@/components/common/Tip"
import { NEED_ROW, citationText, materialNeedsOf } from "@/lib/material-needs"

const STRESS = { dimension: "pressure", sign: "positive" } as const
const DENSITY = { dimension: "density", sign: "positive" } as const

/** How the library's strength is meant: a design minimum or an average. */
const BASIS: Record<StrengthBasis, string> = { minimum: "design minimum", typical: "typical" }

type Shown = Pick<MaterialProperties, "E" | "nu" | "density" | "yield">

/** A company material's values, in the units the library's are shown in. */
const companyValues = (m: CompanyMaterial): Shown => ({
  E: m.E.value,
  nu: m.nu,
  density: m.density.value,
  yield: m.yield.value,
})

/** The picker's value for a company material, apart from every library id. */
const COMPANY = "company:"

/** The company's materials from the standards in force; none when no standards apply. */
const companyOf = (snap: StudySnapshot): readonly CompanyMaterial[] =>
  snap.standards.inForce.state === "applied"
    ? (snap.standards.inForce.rules.materials?.company ?? [])
    : []

/**
 * A material's properties; `basis` says how its yield was measured (library materials only). The
 * thermal rows the study reads follow (`needs`), each with its source on hover for a library one.
 */
function Properties({
  m,
  basis,
  needs = [],
  library = null,
}: {
  m: Shown & Partial<MaterialProperties>
  basis: StrengthBasis | null
  needs?: readonly MaterialNeed[]
  library?: LibraryMaterial | null
}) {
  const rows: [string, string, string][] = [
    ["Elastic modulus", formatNumber(m.E / 1000, 3), "GPa"],
    ["Poisson's ratio", formatNumber(m.nu, 3), ""],
    ["Mass density", formatNumber(m.density * 1e9, 3), "g/cm³"],
    [
      "Yield strength",
      m.yield === null ? "unknown" : formatNumber(m.yield),
      m.yield === null ? "" : basis === null ? "MPa" : `MPa, ${BASIS[basis]}`,
    ],
  ]
  const thermal = needs.map((n) => {
    const row = NEED_ROW[n]
    return {
      key: row.label,
      value: row.of(m),
      source: library === null ? null : citationText(library, row.cited),
    }
  })
  // Hairline rows straight on the panel: no box around the table (DESIGN.md "Spacing over boxes").
  return (
    <Table className="text-xs">
      <TableBody>
        {rows.map(([k, v, u]) => (
          <TableRow key={k}>
            <TableCell className="h-7 py-0 pl-0 text-dim">{k}</TableCell>
            <TableCell numeric className="num h-7 py-0 pr-0">
              {v}
              {u ? ` ${u}` : ""}
            </TableCell>
          </TableRow>
        ))}
        {thermal.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="h-7 py-0 pl-0 text-dim">
              {r.source === null ? (
                r.key
              ) : (
                <Tip label={r.key} detail={`From ${r.source}`}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto p-0 text-xs font-normal text-dim"
                  >
                    {r.key}
                  </Button>
                </Tip>
              )}
            </TableCell>
            <TableCell numeric className="num h-7 py-0 pr-0">
              {r.value}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function MaterialPanel({ snap }: { snap: StudySnapshot }) {
  const current = snap.material
  const company = companyOf(snap)
  // A company material is assigned as a custom one with its name: shown again as the company's.
  const companyNow = current?.id === null ? company.find((m) => m.name === current.name) : undefined
  const isCustom = current !== null && current.id === null && companyNow === undefined
  const [mode, setMode] = useState<"library" | "custom">(isCustom ? "custom" : "library")
  const [chosen, setChosen] = useState<string>(
    companyNow !== undefined
      ? `${COMPANY}${companyNow.id}`
      : (current?.id ?? (company[0] === undefined ? "al-6061-t6" : `${COMPANY}${company[0].id}`)),
  )
  const [query, setQuery] = useState("")
  const [custom, setCustom] = useState({
    name: isCustom ? current.name : "My material",
    E: "69 GPa",
    nu: "0.33",
    density: "2.7 g/cm^3",
    yield: "276 MPa",
  })
  // The thermal properties this study reads: shown, and asked of a custom material.
  const needs = materialNeedsOf(snap)
  const [thermal, setThermal] = useState<Readonly<Record<MaterialNeed, string>>>({
    conductivity: NEED_ROW.conductivity.field.start,
    specificHeat: NEED_ROW.specificHeat.field.start,
    expansion: NEED_ROW.expansion.field.start,
  })
  const thermalOk = needs.every((n) => parseField(thermal[n], NEED_ROW[n].field.quantity).ok)
  const close = useUi((s) => s.closeEditor)
  const def = isMaterialId(chosen) ? materialLibrary[chosen] : undefined
  const companyChosen = company.find((m) => `${COMPANY}${m.id}` === chosen)
  const nu = Number(custom.nu)
  const nuOk = custom.nu.trim() !== "" && nu >= 0 && nu < 0.5
  // What material.assign would refuse, said under its field as the person types (spec 51 M1-M3).
  const refusal = materialRefusal({ ...custom, name: custom.name.trim(), nu })
  const customOk =
    refusal === null &&
    custom.name.trim() !== "" &&
    parseField(custom.E, STRESS).ok &&
    parseField(custom.density, DENSITY).ok &&
    parseField(custom.yield, STRESS).ok &&
    thermalOk &&
    nuOk
  // The library's own search, the one agents use: it also knows the trade names a material is
  // searched by, without ever showing them.
  // Built-in materials the company standards forbid are left out.
  const allowed = new Set<string>(
    allowedMaterialIds(
      searchMaterials(query).map((m) => m.id),
      snap.standards.inForce,
    ),
  )
  const found = searchMaterials(query).filter((m) => allowed.has(m.id))
  const words = query.trim().toLowerCase()
  const companyFound = company.filter(
    (m) => words === "" || m.name.toLowerCase().includes(words) || m.id.includes(words),
  )
  // An assembly's bodies, to give this material to some of them (none ticked: every body without
  // its own).
  const bodies = bodyChoices(snap)
  const [ticked, setTicked] = useState<readonly string[]>([])
  const target = materialTarget(ticked)
  const forBodies = target === undefined ? {} : { target }

  const ok = async () =>
    mode === "library"
      ? companyChosen
        ? exec({ ...companyMaterialCommand(companyChosen), ...forBodies }, { quiet: true })
        : def
          ? exec({ cmd: "material.assign", material: def.id, ...forBodies }, { quiet: true })
          : null
      : exec(
          {
            cmd: "material.assign",
            custom: {
              name: custom.name.trim(),
              E: custom.E,
              nu,
              density: custom.density,
              yield: custom.yield,
              ...Object.fromEntries(needs.map((n) => [NEED_ROW[n].field.key, thermal[n].trim()])),
            },
            ...forBodies,
          },
          { quiet: true },
        )
  return (
    <PropertiesPanel
      icon="material"
      title="Material"
      about={
        geometryName(snap) !== null
          ? `For ${geometryName(snap)}. Linear elastic, isotropic.`
          : "Linear elastic, isotropic."
      }
      okDisabled={mode === "library" ? !def && !companyChosen : !customOk}
      okReason={mode === "library" ? "Choose a material." : "Fix the values."}
      onOk={ok}
      onCancel={close}
    >
      {bodies.length === 0 ? null : (
        <fieldset className="mb-4 flex flex-col gap-2">
          <legend className="mb-2 text-xs text-dim">
            Apply to {ticked.length === 0 ? "every body without its own" : "the ticked bodies"}
          </legend>
          {bodies.map((b) => (
            <label key={b.handle} className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={ticked.includes(b.handle)}
                onCheckedChange={(on) =>
                  setTicked(on ? [...ticked, b.handle] : ticked.filter((h) => h !== b.handle))
                }
              />
              {b.label}
            </label>
          ))}
        </fieldset>
      )}
      <Tabs
        value={mode}
        onValueChange={(v) => setMode(v as "library" | "custom")}
        className="gap-4"
      >
        <TabsList className="w-full">
          <TabsTrigger value="library">Library</TabsTrigger>
          <TabsTrigger value="custom">Custom</TabsTrigger>
        </TabsList>
        <TabsContent value="library" className="flex flex-col gap-5">
          {/* No box around the list: a search field, then rows grouped by family and sized so the
              list ends on a whole row (8 × 28px) and fades where it scrolls. */}
          <Command
            shouldFilter={false}
            className="rounded-none bg-transparent p-0 **:[[cmdk-group-heading]]:flex **:[[cmdk-group-heading]]:h-7 **:[[cmdk-group-heading]]:items-center **:[[cmdk-group-heading]]:py-0 **:[[cmdk-group]]:p-0 **:[[cmdk-item]]:h-7 **:[[cmdk-item]]:py-0"
          >
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search 6061, 316, magnesium, 718…"
            />
            <CommandList ref={fadeEdges} className={`max-h-56 ${FADE_EDGES}`}>
              <CommandEmpty>No match. Try “steel” or use Custom.</CommandEmpty>
              {companyFound.length === 0 ? null : (
                <CommandGroup heading="Company">
                  {companyFound.map((m) => (
                    <CommandItem
                      key={m.id}
                      value={`${COMPANY}${m.id}`}
                      data-checked={`${COMPANY}${m.id}` === chosen}
                      onSelect={() => setChosen(`${COMPANY}${m.id}`)}
                    >
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="num text-right text-xs">{`${formatNumber(m.yield.value)} MPa`}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {MATERIAL_FAMILIES.map((f) => {
                const rows = found.filter((m) => m.family === f)
                return rows.length === 0 ? null : (
                  <CommandGroup key={f} heading={f}>
                    {rows.map((m) => (
                      <CommandItem
                        key={m.id}
                        value={m.id}
                        data-checked={m.id === chosen}
                        onSelect={() => setChosen(m.id)}
                      >
                        <span className="min-w-0 flex-1 truncate">{m.name}</span>
                        <span className="num text-right text-xs">
                          {m.yield === null ? "" : `${formatNumber(m.yield)} MPa`}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )
              })}
            </CommandList>
          </Command>
          {/* The chosen row is ticked in the list above, so the table needs no heading. */}
          {companyChosen ? (
            <>
              <Properties m={companyValues(companyChosen)} basis={null} />
              <p className="text-xs text-pretty">{companyChosen.source}</p>
            </>
          ) : def ? (
            <Properties m={def} basis={def.yieldBasis} needs={needs} library={def} />
          ) : null}
        </TabsContent>
        <TabsContent value="custom" className="flex flex-col gap-3">
          <TextField
            label="Name"
            value={custom.name}
            onChange={(v) => setCustom({ ...custom, name: v })}
          />
          <UnitInput
            label="Elastic modulus"
            kind={STRESS}
            value={custom.E}
            onChange={(v) => setCustom({ ...custom, E: v })}
            refusal={refusal?.field === "E" ? refusal : null}
          />
          <TextField
            mono
            label="Poisson's ratio"
            value={custom.nu}
            onChange={(v) => setCustom({ ...custom, nu: v })}
            error={nuOk ? null : "Use 0 to 0.49; metals are 0.3."}
          />
          <UnitInput
            label="Mass density"
            kind={DENSITY}
            value={custom.density}
            onChange={(v) => setCustom({ ...custom, density: v })}
            refusal={refusal?.field === "density" ? refusal : null}
          />
          <UnitInput
            label="Yield strength"
            kind={STRESS}
            value={custom.yield}
            onChange={(v) => setCustom({ ...custom, yield: v })}
            help="Used for the factor of safety."
          />
          {needs.map((n) => (
            <UnitInput
              key={n}
              label={NEED_ROW[n].label}
              kind={NEED_ROW[n].field.quantity}
              value={thermal[n]}
              onChange={(v) => setThermal({ ...thermal, [n]: v })}
              help="This study's type reads it from the material."
            />
          ))}
        </TabsContent>
      </Tabs>
    </PropertiesPanel>
  )
}
