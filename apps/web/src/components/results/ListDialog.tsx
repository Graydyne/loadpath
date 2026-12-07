import { useState } from "react"
import { Result } from "effect"
import {
  type ListField,
  type ResultsListed,
  type Vec3,
  formatColumn,
  formatCount,
  formatDataNumber,
} from "@loadpath/contracts"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { ErrorLine } from "@/components/common/FieldRow"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { commandContext } from "../shell/command-context"
import { bounds } from "../viewport/scene-data"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"

const FIELDS: readonly [ListField, ...ListField[]] = ["vonMises", "principalMax", "displacement"]
const POINTS = 21

const header = (c: ResultsListed["columns"][number]) =>
  c.unit === "" ? c.label : `${c.label} (${c.unit})`

type Cell = number | boolean | null

/**
 * Each column's cells as a person reads them: one shared column format (the same decimals down
 * the column), yes/no, empty outside the part.
 */
function cellFormats(rows: readonly (readonly Cell[])[], width: number) {
  return Array.from({ length: width }, (_, j) => {
    const numbers = rows.map((r) => r[j]).filter((c): c is number => typeof c === "number")
    const format = formatColumn(numbers)
    return (cell: Cell): string =>
      cell === null ? "" : typeof cell === "boolean" ? (cell ? "yes" : "no") : format(cell)
  })
}

/** "35.36, 35.36, 10" → [35.36, 35.36, 10]; null unless it is three numbers. */
export function parsePoint(text: string): Vec3 | null {
  const parts = text.split(",").map((s) => s.trim())
  if (parts.length !== 3 || parts.some((p) => p === "")) return null
  const [x, y, z] = parts.map(Number)
  return x !== undefined && y !== undefined && z !== undefined && [x, y, z].every(Number.isFinite)
    ? [x, y, z]
    : null
}

/** Plain digits and an ASCII minus, so the text parses back (parsePoint). */
const pointText = (p: Vec3) => p.map((v) => formatDataNumber(v)).join(", ")

/** A line through the part's middle along its longest side, a start an engineer can edit. */
function defaultPath(positions: Float32Array | null): { from: string; to: string } {
  if (positions === null) return { from: "0, 0, 0", to: "10, 0, 0" }
  const { min, max, center } = bounds(positions)
  const spans = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
  const axis = spans.indexOf(Math.max(...spans))
  const at = (v: number): Vec3 => center.map((c, i) => (i === axis ? v : c)) as unknown as Vec3
  return { from: pointText(at(min[axis] ?? 0)), to: pointText(at(max[axis] ?? 0)) }
}

/** The listed table: columns with units in the header, one row per point. */
export function ListTable({ listed }: { listed: ResultsListed }) {
  if (listed.format !== "json") return null
  const formats = cellFormats(listed.rows, listed.columns.length)
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2">
      {listed.notes.map((n) => (
        <p key={n} className="text-sm">
          {n}
        </p>
      ))}
      <ScrollArea className="max-h-[320px] w-full min-w-0">
        <Table aria-label={`${formatCount(listed.count)} listed values`}>
          <TableHeader>
            <TableRow>
              {listed.columns.map((c) => (
                <TableHead key={c.key} className="text-right">
                  {header(c)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {listed.rows.map((row, i) => (
              <TableRow key={i}>
                {row.map((cell, j) => (
                  <TableCell key={listed.columns[j]?.key ?? j} className="tnum text-right">
                    {formats[j]?.(cell)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ScrollArea>
    </div>
  )
}

/** The same table as CSV, as results.list writes it for an agent. */
async function listCsv(path: { from: Vec3; to: Vec3; points: number }): Promise<string | null> {
  const r = await commandContext().run({ cmd: "results.list", path, fields: FIELDS, format: "csv" })
  return Result.isSuccess(r) && r.success.format === "csv" ? r.success.csv : null
}

export function ListDialog() {
  const open = useUi((s) => s.listOpen)
  const setOpen = useUi((s) => s.setOpen)
  return (
    <Dialog open={open} onOpenChange={(o) => setOpen("list", o)}>
      <DialogContent className="sm:max-w-[820px]">{open ? <ListForm /> : null}</DialogContent>
    </Dialog>
  )
}

export function ListForm({ initial = null }: { initial?: ResultsListed | null }) {
  const positions = useSession((s) => s.results?.surface.positions ?? null)
  const [path, setPath] = useState(() => defaultPath(positions))
  const [listed, setListed] = useState<ResultsListed | null>(initial)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const from = parsePoint(path.from)
  const to = parsePoint(path.to)
  const error =
    refused ??
    (from === null || to === null ? "Give each end as three numbers in mm: x, y, z." : null)
  const asked = from !== null && to !== null ? { from, to, points: POINTS } : null
  const submit = async () => {
    if (asked === null) return
    setBusy(true)
    const r = await commandContext().run({
      cmd: "results.list",
      path: asked,
      fields: FIELDS,
      format: "json",
    })
    setBusy(false)
    if (Result.isSuccess(r)) {
      setListed(r.success)
      setRefused(null)
    } else setRefused(`${r.failure.message} ${r.failure.fix}`)
  }
  const copy = async () => {
    if (asked === null) return
    const csv = await listCsv(asked)
    if (csv !== null) await navigator.clipboard.writeText(csv)
  }
  const save = async () => {
    if (asked === null) return
    const csv = await listCsv(asked)
    if (csv === null) return
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    const a = document.createElement("a")
    a.href = url
    a.download = "loadpath-values.csv"
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>List values along a line</DialogTitle>
        <DialogDescription className="text-foreground">
          Stress and displacement at {POINTS} evenly spaced points on a straight line through the
          part, read inside the elements.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 items-end gap-2">
        <Field className="min-w-0 flex-1 gap-1.5" data-invalid={error !== null}>
          <FieldLabel htmlFor="list-from">From (mm)</FieldLabel>
          <Input
            id="list-from"
            className="num"
            spellCheck={false}
            value={path.from}
            onChange={(e) => {
              setPath({ ...path, from: e.target.value })
              setRefused(null)
            }}
          />
        </Field>
        <Field className="min-w-0 flex-1 gap-1.5" data-invalid={error !== null}>
          <FieldLabel htmlFor="list-to">To (mm)</FieldLabel>
          <Input
            id="list-to"
            className="num"
            spellCheck={false}
            value={path.to}
            onChange={(e) => {
              setPath({ ...path, to: e.target.value })
              setRefused(null)
            }}
          />
        </Field>
        <Button type="submit" disabled={asked === null || busy}>
          {busy ? <Spinner label="Listing" /> : null}
          List
        </Button>
      </div>
      <ErrorLine id="list-error" error={error} />
      {listed !== null ? <ListTable listed={listed} /> : null}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={listed === null}
          onClick={() => void copy()}
        >
          Copy CSV
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={listed === null}
          onClick={() => void save()}
        >
          Save CSV
        </Button>
      </DialogFooter>
    </form>
  )
}
