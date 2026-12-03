import { useState } from "react"
import { formatNumber } from "../../lib/format"
import { UnitInput } from "@/components/common/UnitInput"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { FieldError } from "@/components/ui/field"
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  MATERIAL_IDS,
  isMaterialId,
  materialLibrary,
  type MaterialProperties,
} from "@loadpath/contracts"
import { parseField } from "@/lib/quantity"
import { geometryName } from "@/lib/study-view"
import type { StudySnapshot } from "@/protocol"
import { exec } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { MaterialIcon } from "../icons"
import { PropertiesPanel, TextField } from "./PropertiesPanel"

const LIBRARY = MATERIAL_IDS.map((id) => materialLibrary[id])
const familyOf = (m: MaterialProperties) =>
  m.printed ? "Printed plastics" : (m.name.split(" ")[0] ?? "Metals")
const STRESS = { dimension: "pressure", sign: "positive" } as const
const DENSITY = { dimension: "density", sign: "positive" } as const

function Properties({ m }: { m: MaterialProperties }) {
  const rows: [string, string, string][] = [
    ["Elastic modulus", formatNumber(m.E / 1000, 3), "GPa"],
    ["Poisson's ratio", formatNumber(m.nu, 3), ""],
    ["Mass density", formatNumber(m.density * 1e9, 3), "g/cm³"],
    [
      "Yield strength",
      m.yield === null ? "unknown" : formatNumber(m.yield),
      m.yield === null ? "" : "MPa",
    ],
  ]
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table className="text-xs">
        <TableBody>
          {rows.map(([k, v, u]) => (
            <TableRow key={k}>
              <TableCell className="py-1.5 text-dim">{k}</TableCell>
              <TableCell numeric className="num py-1.5">
                {v} <span className="text-faint">{u}</span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function MaterialPanel({ snap }: { snap: StudySnapshot }) {
  const current = snap.material
  const isCustom = current !== null && current.id === null
  const [mode, setMode] = useState<"library" | "custom">(isCustom ? "custom" : "library")
  const [chosen, setChosen] = useState<string>(current?.id ?? "al-6061-t6")
  const [custom, setCustom] = useState({
    name: isCustom ? current.name : "My material",
    E: "69 GPa",
    nu: "0.33",
    density: "2.7 g/cm^3",
    yield: "276 MPa",
  })
  const close = useUi((s) => s.closeEditor)
  const def = isMaterialId(chosen) ? materialLibrary[chosen] : undefined
  const nu = Number(custom.nu)
  const nuOk = custom.nu.trim() !== "" && nu >= 0 && nu < 0.5
  const customOk =
    custom.name.trim() !== "" &&
    parseField(custom.E, STRESS).ok &&
    parseField(custom.density, DENSITY).ok &&
    parseField(custom.yield, STRESS).ok &&
    nuOk
  const families = [...new Set(LIBRARY.map(familyOf))]

  const ok = async () =>
    mode === "library"
      ? def
        ? exec({ cmd: "material.assign", material: def.id }, { quiet: true })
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
            },
          },
          { quiet: true },
        )
  return (
    <PropertiesPanel
      icon={MaterialIcon}
      title="Material"
      subtitle={
        geometryName(snap) !== null
          ? `For ${geometryName(snap)}. Linear elastic, isotropic.`
          : undefined
      }
      okDisabled={mode === "library" ? !def : !customOk}
      okReason={mode === "library" ? "Choose a material." : "Fix the values."}
      onOk={ok}
      onCancel={close}
    >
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
          <Command className="rounded-lg border">
            <CommandInput placeholder="Search aluminium, 304, PLA…" />
            <CommandList className="max-h-[248px]">
              <CommandEmpty>No match. Try “steel” or use Custom.</CommandEmpty>
              {families.map((f) => (
                <CommandGroup key={f} heading={f}>
                  {LIBRARY.filter((m) => familyOf(m) === f).map((m) => (
                    <CommandItem
                      key={m.id}
                      value={m.name}
                      keywords={[m.id, f]}
                      data-checked={m.id === chosen}
                      onSelect={() => setChosen(m.id)}
                    >
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="num text-right text-xs text-dim">
                        {m.yield === null ? "" : `${formatNumber(m.yield)} MPa`}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
          {/* The chosen row is ticked in the list above, so the table needs no heading. */}
          {def ? <Properties m={def} /> : null}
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
          />
          <TextField
            mono
            label="Poisson's ratio"
            value={custom.nu}
            onChange={(v) => setCustom({ ...custom, nu: v })}
          />
          {!nuOk ? (
            <FieldError className="-mt-1 text-xs">
              Poisson's ratio must be at least 0 and below 0.5; metals are about 0.3.
            </FieldError>
          ) : null}
          <UnitInput
            label="Mass density"
            kind={DENSITY}
            value={custom.density}
            onChange={(v) => setCustom({ ...custom, density: v })}
          />
          <UnitInput
            label="Yield strength"
            kind={STRESS}
            value={custom.yield}
            onChange={(v) => setCustom({ ...custom, yield: v })}
            help="Used for the factor of safety."
          />
        </TabsContent>
      </Tabs>
    </PropertiesPanel>
  )
}
