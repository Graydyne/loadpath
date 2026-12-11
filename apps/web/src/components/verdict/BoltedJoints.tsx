import { useState } from "react"
import { type JointState, convert, formatNumber, staticSummaryOf } from "@loadpath/contracts"
import type { StudySnapshot } from "../../protocol"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/** kN to 3 significant digits. */
const kN = (n: number) => formatNumber(convert("force", n, "N", "kN"), 3)

const STATE_WORDS: { readonly [S in JointState]: string } = {
  closed: "closed",
  opening: "opening",
  separated: "separated",
}

/** Which end of the two steps the table shows. */
type Stage = "tightened" | "loaded"

/**
 * Each preloaded bolt and the faces it clamps (assemblies spec 09), in the state after tightening
 * or after the service load: the bolt's tension and the clamp force near it, then how the joint
 * ended and its joint constant. Bonded faces have no clamp force of their own and cannot open in
 * the model, which the row says in words.
 */
export function BoltedJoints({ snap }: { snap: StudySnapshot }) {
  const [stage, setStage] = useState<Stage>("loaded")
  const s = snap.results ? staticSummaryOf(snap.results.summary) : null
  const joints = s?.joints ?? []
  if (joints.length === 0) return null
  const rowOf = (bolt: string) => s?.connectors?.find((r) => r.name === bolt)
  return (
    <section aria-label="Bolted joints" className="pl-[22px]">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium">Bolted joints</h3>
        <ToggleGroup
          aria-label="Bolted joints at"
          variant="outline"
          size="sm"
          value={[stage]}
          onValueChange={(next: string[]) => {
            const v = next[0]
            if (v === "tightened" || v === "loaded") setStage(v)
          }}
        >
          <ToggleGroupItem value="tightened" aria-label="After tightening">
            After tightening
          </ToggleGroupItem>
          <ToggleGroupItem value="loaded" aria-label="After the service load">
            After load
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 pl-0 font-normal">Bolt</TableHead>
            <TableHead className="h-7 font-normal">Clamps</TableHead>
            <TableHead className="h-7 text-right font-normal">Bolt, kN</TableHead>
            <TableHead className="h-7 text-right font-normal">Clamp, kN</TableHead>
            <TableHead className="h-7 font-normal">Joint</TableHead>
            <TableHead className="h-7 pr-0 text-right font-normal">C</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {joints.map((j) => {
            const row = rowOf(j.bolt)
            const bolt = stage === "tightened" ? row?.bolt?.preload?.reached : row?.axial
            const clamp = j.clamp === null ? null : j.clamp[stage]
            return (
              <TableRow key={`${j.bolt}|${j.between.join("|")}`} className="hover:bg-transparent">
                <TableCell className="max-w-0 truncate py-1.5 pl-0" title={j.bolt}>
                  {j.bolt}
                </TableCell>
                <TableCell className="max-w-0 truncate py-1.5">{`${j.between[0]} to ${j.between[1]}`}</TableCell>
                <TableCell numeric className="num py-1.5">
                  {bolt === undefined ? "" : kN(bolt)}
                </TableCell>
                <TableCell numeric className="num py-1.5">
                  {clamp === null ? "bonded" : kN(Math.max(clamp, 0))}
                </TableCell>
                <TableCell className="py-1.5">
                  {j.state === null
                    ? "cannot open"
                    : stage === "tightened"
                      ? "closed"
                      : STATE_WORDS[j.state]}
                </TableCell>
                <TableCell numeric className="num py-1.5 pr-0">
                  {j.jointConstant === null ? "" : formatNumber(j.jointConstant, 2)}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </section>
  )
}
