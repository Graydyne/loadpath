import {
  convert,
  FaceIdSchema,
  formatFactor,
  formatNumber,
  staticSummaryOf,
} from "@loadpath/contracts"
import type { StudySnapshot } from "../../protocol"
import { useUi } from "../../state/ui-store"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/** kN to 3 significant digits, solver noise as 0. */
const kN = (n: number) => formatNumber(Math.abs(n) < 1e-6 ? 0 : convert("force", n, "N", "kN"), 3)

/**
 * What each spring, rigid link and bolt carried (assemblies specs 07 and 08): one row per
 * connector, a pattern's bolts one row each. A bolt pushed instead of pulled is not judged, and
 * the row says so in its safety factor's place. Hovering a row shows its faces on the part.
 */
export function ConnectorForces({ snap }: { snap: StudySnapshot }) {
  const setPreview = useUi((s) => s.setPreview)
  const s = snap.results ? staticSummaryOf(snap.results.summary) : null
  const rows = s?.connectors ?? []
  if (rows.length === 0) return null
  const facesOf = (itemId: string) =>
    (snap.items.find((i) => i.id === itemId)?.faces ?? []).map((f) => FaceIdSchema.make(f))
  return (
    <section aria-label="Connector forces" className="pl-[22px]">
      <h3 className="mb-1 text-xs font-medium">Connector forces</h3>
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 pl-0 font-normal">Connector</TableHead>
            <TableHead className="h-7 text-right font-normal">Tension, kN</TableHead>
            <TableHead className="h-7 text-right font-normal">Shear, kN</TableHead>
            <TableHead className="h-7 text-right font-normal">Bending, N·m</TableHead>
            <TableHead className="h-7 pr-0 text-right font-normal">Safety factor</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow
              key={r.name}
              onPointerEnter={() => setPreview("combo", facesOf(r.itemId))}
              onPointerLeave={() => setPreview("combo", null)}
            >
              <TableCell className="max-w-0 truncate py-1.5 pl-0" title={r.name}>
                {r.name}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {kN(r.axial)}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {kN(r.shear)}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {formatNumber(convert("moment", r.bending, "N*mm", "N*m"), 3)}
              </TableCell>
              <TableCell numeric className="num py-1.5 pr-0">
                {r.bolt?.inCompression === true
                  ? "in compression: not judged"
                  : r.safetyFactor === null
                    ? "–"
                    : formatFactor(r.safetyFactor)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}
