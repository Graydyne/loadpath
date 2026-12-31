import { authorName, formatDateTime, personWords } from "@loadpath/contracts"
import { STALE_CHANGED } from "@loadpath/study"
import type { Author, UpAxis } from "@loadpath/contracts"
import {
  type ForceCells,
  NO_DEVIATIONS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  type ReportDocument as ReportModel,
  type ReportResults,
  type ReportSetupRow,
  reportModel,
} from "@loadpath/report"
import { Canvas, useFrame, useThree } from "@react-three/fiber"
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Vector3, type OrthographicCamera } from "three"
import type { Vec3 } from "@loadpath/viewport/three"
import { type PlotField, plotField } from "../../lib/plot"
import { reportInputOf } from "../../lib/report-input"
import type { StudySnapshot } from "../../protocol"
import { displacementOf, type ResultScene } from "../../state/scene-loader"
import { useSession } from "../../state/session-store"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { Logo } from "@/components/brand/Logo"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { Icon } from "../icon"
import { Edges } from "../viewport/Edges"
import { Legend } from "../viewport/Legend"
import { PartMesh } from "../viewport/PartMesh"
import { bounds, MODEL_ROTATION } from "../viewport/scene-data"
import { modelToWorldUp, UP_TURN, upOf } from "../../lib/up-frame"
import { viewportColors } from "../viewport/theme-colors"
import { useUi } from "@/state/ui-store"
import { StatusIcon, VerdictHeadline } from "../verdict/VerdictCard"
import { ExportReportMenu } from "./ExportReportMenu"

/*
 * The study report on screen. It renders the same model as the exported file
 * (@loadpath/report `reportModel`), so every sentence and number reads the same in both; only
 * the stale state, which the file never shows, is the app's own.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 break-inside-avoid">
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </section>
  )
}

function Verdict({ r, stale }: { r: ReportResults; stale: string | null }) {
  const v = r.verdict
  return (
    <section aria-label="Verdict" className="grid gap-1.5 break-inside-avoid">
      {stale !== null ? (
        <p className="mb-2 text-sm">{stale} This is the last run's report.</p>
      ) : null}
      <p aria-label="Headline" className={cn("text-base text-pretty", stale && "text-dim")}>
        <VerdictHeadline h={v.headline} muted={stale !== null} />
      </p>
      <p aria-label="Verdict detail" className="text-sm text-pretty">
        {v.detail}
        {v.detail === "" || stale !== null ? null : " "}
        {stale !== null ? null : (
          <span className={cn(v.badge === "red" && "text-fail")}>{v.trust}</span>
        )}
      </p>
      {v.notes.length > 0 ? (
        <ul className="mt-1 grid gap-1 text-sm">
          {v.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** Iso view, fitted to the part, once: the figure is a picture, not a viewer. */
function FitIso({ center, radius, up }: { center: Vec3; radius: number; up: UpAxis }) {
  const get = useThree((s) => s.get)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  useLayoutEffect(() => {
    const camera = get().camera as OrthographicCamera
    const target = new Vector3(...modelToWorldUp(up, center))
    camera.up.set(0, 1, 0)
    camera.position.copy(target).addScaledVector(new Vector3(1, 0.8, 1).normalize(), radius * 6)
    camera.lookAt(target)
    camera.zoom = Math.min(size.width, size.height) / (2 * radius * 1.1)
    camera.updateProjectionMatrix()
    invalidate()
  }, [get, size, center, radius, up, invalidate])
  return null
}

/** Tells the figure once the canvas has drawn its first frame. */
function FirstFrame({ onDrawn }: { onDrawn: () => void }) {
  const done = useRef(false)
  useFrame(() => {
    if (done.current) return
    done.current = true
    // After this frame reaches the screen.
    requestAnimationFrame(onDrawn)
  })
  return null
}

/**
 * The von Mises contour on the undeformed part with its legend, as the exported report leads with
 * it (familiar FEA reports open on the plot). Drawn from the run's result scene with the viewport's
 * own mesh, edges and legend, so it is the picture the study showed. Its place and shape show from
 * the first paint: a legend and a part in outline until the result has loaded and drawn, so the
 * page never jumps. Nothing for a run with no skin (refused, or the gallery's fixture studies).
 */
function ResultPlot({ snap }: { snap: StudySnapshot }) {
  const scene = useSession((s) => s.results)
  const colormap = useUi((s) => s.colormap)
  const results = snap.results
  const result = scene !== null && results?.skin?.positions === scene.key ? scene : null
  const field = useMemo(
    () =>
      result && results
        ? plotField("vonMises", result, results.summary, { deformation: null })
        : null,
    [result, results],
  )
  const box = useMemo(() => (result ? bounds(result.surface.positions) : null), [result])
  const [drawnKey, setDrawnKey] = useState<string | null>(null)
  if (results === null || results.skin === null) return null
  const ready = result !== null && field !== null && box !== null
  const drawn = ready && drawnKey === result.key
  return (
    <figure
      aria-label="von Mises stress on the part"
      aria-busy={!drawn}
      className="viewport-bg grid h-[380px] grid-cols-[auto_1fr] gap-3 overflow-hidden rounded-xl p-3 break-inside-avoid"
    >
      <div className="self-start">
        {ready ? (
          <Legend model={field.model} colormap={colormap} banded={false} stale={results.stale} />
        ) : (
          <Skeleton data-skeleton="legend" className="h-[300px] w-[208px] rounded-xl" />
        )}
      </div>
      <div className="relative min-w-0">
        {drawn ? null : (
          <Skeleton
            data-skeleton="part"
            className="absolute inset-[12%] rounded-[40%_30%_45%_25%] opacity-60"
          />
        )}
        {ready ? (
          <PlotCanvas
            up={upOf(snap)}
            result={result}
            field={field}
            box={box}
            stale={results.stale}
            onDrawn={() => setDrawnKey(result.key)}
          />
        ) : null}
      </div>
    </figure>
  )
}

/** The plot's canvas: the part, its contour and edges, fitted iso. */
function PlotCanvas({
  up,
  result,
  field,
  box,
  stale,
  onDrawn,
}: {
  /** Which model axis stands up, as the study shows the part. */
  up: UpAxis
  result: ResultScene
  field: PlotField
  box: { readonly center: Vec3; readonly radius: number }
  stale: boolean
  onDrawn: () => void
}) {
  const geometry = useSession((s) => s.geometry)
  const theme = useUi((s) => s.theme)
  const colormap = useUi((s) => s.colormap)
  const colors = viewportColors(theme)
  return (
    <Canvas
      frameloop="demand"
      orthographic
      dpr={[1, 2]}
      // Kept after drawing, so the picture prints.
      gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
      camera={{ near: -5000, far: 5000 }}
      aria-hidden
    >
      <ambientLight intensity={0.55} />
      <directionalLight position={[-60, 120, 80]} intensity={1.6} />
      <directionalLight position={[80, -20, 40]} intensity={0.4} />
      <group rotation={MODEL_ROTATION}>
        <group rotation={UP_TURN[up]}>
          <PartMesh
            surface={result.surface}
            field={field}
            displacement={displacementOf(result)}
            resultKey={result.key}
            palette={colors.part}
            colormap={colormap}
            banded={false}
            meshView={false}
            deform={0}
            animate={false}
            stale={stale}
            clip={null}
          />
          {geometry ? (
            <Edges
              outlines={geometry.outlines}
              result={result}
              color={colors.edge}
              deform={0}
              animate={false}
              clip={null}
            />
          ) : null}
        </group>
      </group>
      <FitIso center={box.center} radius={box.radius} up={up} />
      <FirstFrame onDrawn={onDrawn} />
    </Canvas>
  )
}

function Checks({ r }: { r: ReportResults }) {
  return (
    <Section title="Quality checks">
      <ul aria-label="Quality checks" className="grid gap-1.5 text-sm">
        {r.checks.map((c) => (
          <li key={c.id} className="grid grid-cols-[16px_120px_1fr] items-start gap-x-2 leading-5">
            <span className="flex h-5 items-center">
              <StatusIcon s={c.status} />
            </span>
            <span className="text-dim">{c.label}</span>
            <span className="text-pretty">{c.text}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function KeyResults({ r }: { r: ReportResults }) {
  return (
    <Section title="Key results">
      {r.keyResults === "refused" ? (
        <p className="text-sm">{REFUSED_RESULTS}</p>
      ) : (
        <ul aria-label="Key results" className="grid gap-1.5 text-sm">
          {r.keyResults.map((k) => (
            <li key={k.quantity} className="grid grid-cols-[200px_1fr] items-baseline gap-x-2">
              <span className="text-dim">{k.quantity}</span>
              <span className="text-pretty">{k.line}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

const FORCE_HEADS = ["Fx", "Fy", "Fz", "Resultant"] as const

function ForceRow({ name, cells, last }: { name: string; cells: ForceCells; last?: boolean }) {
  return (
    <TableRow className={cn("hover:bg-transparent", last && "border-0")}>
      <TableCell className="pl-0">{name}</TableCell>
      {cells.map((x, i) => (
        <TableCell key={FORCE_HEADS[i]} numeric className="last:pr-0">
          {x}
        </TableCell>
      ))}
    </TableRow>
  )
}

function Reactions({ r }: { r: ReportResults }) {
  const t = r.reactions
  if (t === null) return null
  return (
    <Section title="Reaction forces (N)">
      <Table aria-label="Reaction forces" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[36%] pl-0 font-medium">Fixture</TableHead>
            {FORCE_HEADS.map((h) => (
              <TableHead key={h} className="h-8 text-right font-medium last:pr-0">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {t.rows.map((x, i) => (
            <ForceRow key={`${x.name}-${i}`} name={x.name} cells={x.cells} />
          ))}
        </TableBody>
        <TableFooter className="border-line-strong bg-transparent font-normal">
          <ForceRow name="Sum of reactions" cells={t.sum} />
          <ForceRow name="Applied loads" cells={t.applied} last />
        </TableFooter>
      </Table>
    </Section>
  )
}

function Who({ author }: { author: Author | null }) {
  if (author === null) return <span className="text-dim">Default</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <AuthorBadge author={author} /> {authorName(author)}
    </span>
  )
}

/** A setup row's details: lead, facts that each stay on one line, closing note, hash. */
function Details({ row }: { row: ReportSetupRow }) {
  return (
    <>
      {row.details}
      {row.facts.length > 0 ? " " : null}
      {row.facts.map((f, i) => (
        <Fragment key={f}>
          {i > 0 ? " · " : null}
          <span className="whitespace-nowrap">{f}</span>
        </Fragment>
      ))}
      {/* Its own element: a sentence may wrap, unlike the facts before it. */}
      {row.note === null ? null : <span> {row.note}</span>}
      {row.hash === null ? null : (
        <span className="ml-1.5 font-mono text-xs break-all text-dim">{row.hash}</span>
      )}
    </>
  )
}

/** The setup or the mesh: each item, its details, and who set it up. */
function Setup({ title, rows }: { title: "Setup" | "Mesh"; rows: readonly ReportSetupRow[] }) {
  return (
    <Section title={title}>
      <Table aria-label={title} className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[30%] pl-0 font-medium">Item</TableHead>
            <TableHead className="h-8 font-medium">Details</TableHead>
            <TableHead className="h-8 pr-0 font-medium">Set up by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow
              key={r.key}
              className={cn("hover:bg-transparent", r.suppressed && "text-faint")}
            >
              <TableCell className="pl-0 whitespace-normal">{r.item}</TableCell>
              <TableCell className="whitespace-normal text-pretty">
                <Details row={r} />
              </TableCell>
              <TableCell className="pr-0">
                <Who author={r.by} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Singularities({ r }: { r: ReportResults }) {
  if (r.singularities === null) return null
  return (
    <section aria-label="Stress singularities" className="grid gap-3 break-inside-avoid">
      <h2 className="text-sm font-medium">Stress singularities</h2>
      {r.singularities.length === 0 ? (
        <p className="text-sm">{NO_SINGULARITIES}</p>
      ) : (
        <ul className="grid gap-2 text-sm">
          {r.singularities.map((x, i) => (
            <li key={`${x.place}-${i}`} className="text-pretty">
              <span className="font-medium">{x.place}</span>: {x.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Toolchain({ r }: { r: ReportResults }) {
  return (
    <Section title="Toolchain">
      <p className="text-sm text-pretty">{r.toolchain.join(" · ")}</p>
    </Section>
  )
}

function History({ h }: { h: ReportModel["history"] }) {
  if (h.rows.length === 0) return null
  return (
    <Section title="Change history">
      {h.earlier === null ? null : <p className="text-sm">{h.earlier}</p>}
      <Table aria-label="Change history" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[22%] pl-0 font-medium">Time</TableHead>
            <TableHead className="h-8 w-[18%] font-medium">By</TableHead>
            <TableHead className="h-8 pr-0 font-medium">Change</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {h.rows.map((r, i) => (
            <TableRow key={`${r.time}-${i}`} className="hover:bg-transparent">
              <TableCell className="tnum pl-0 text-dim">{r.time}</TableCell>
              <TableCell>{r.author === null ? null : <Who author={r.author} />}</TableCell>
              <TableCell className="pr-0 whitespace-normal text-pretty">{r.text}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

/** Open review notes, as the exported file lists them: where, what it says (and replies), who. */
function Notes({ notes }: { notes: ReportModel["notes"] }) {
  if (notes.length === 0) return null
  return (
    <Section title="Review notes">
      <Table aria-label="Review notes" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[32%] pl-0 font-medium">Where</TableHead>
            <TableHead className="h-8 font-medium">Note</TableHead>
            <TableHead className="h-8 w-[18%] pr-0 font-medium">By</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {notes.map((n) => (
            <TableRow key={n.id} className="align-top hover:bg-transparent">
              <TableCell className="pl-0 whitespace-normal text-pretty">{n.where}</TableCell>
              <TableCell className="whitespace-normal text-pretty">
                {n.text}
                {n.replies.map((r, i) => (
                  <p key={i} className="mt-1">
                    {authorName(r.author)}: {r.text}
                  </p>
                ))}
              </TableCell>
              <TableCell className="pr-0">
                <Who author={n.by} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

/**
 * The report model on screen. `run` is the header's run line; `stale` says why the results may
 * not describe the study any more (the exported file is never stale).
 */
export function ReportBody({
  model,
  run = null,
  stale = null,
  figure = null,
}: {
  model: ReportModel
  run?: string | null
  stale?: string | null
  /** The result plot, under the verdict. */
  figure?: ReactNode
}) {
  const r = model.results
  return (
    <article className="mx-auto grid max-w-[760px] gap-10 px-6 py-10 print:max-w-none print:px-0 print:py-0">
      <header className="flex items-end justify-between gap-6 border-b border-line-strong pb-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-balance">{model.header.title}</h1>
          <p className="mt-1 text-sm">{model.header.sub}</p>
        </div>
        <div className="flex items-center gap-3">
          <p className="tnum text-right text-sm whitespace-nowrap text-dim">
            {run ?? "Not run yet"}
            {model.header.analysis === null ? null : `, ${model.header.analysis.toLowerCase()}`}
          </p>
          <Logo variant="mark" decorative={false} tone="mono" size={20} />
        </div>
      </header>

      {r ? (
        <>
          <Verdict r={r} stale={stale} />
          {figure}
          <Checks r={r} />
          <KeyResults r={r} />
          <Reactions r={r} />
        </>
      ) : (
        <p className="text-sm">No results yet. Run the study, then come back for the report.</p>
      )}
      <Setup title="Setup" rows={model.setup} />
      <Setup title="Mesh" rows={model.mesh} />
      {model.warnings.length > 0 ? (
        <Section title="Warnings still standing">
          <ul aria-label="Warnings" className="grid gap-1 text-sm text-pretty">
            {model.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {model.standards === null ? null : (
        <Section title="Company standards">
          <div className="grid gap-1 text-sm text-pretty">
            <p>{model.standards.sentence}</p>
            {model.standards.deviations.length === 0 ? (
              <p>{NO_DEVIATIONS}</p>
            ) : (
              <ul aria-label="Deviations" className="grid gap-1">
                {model.standards.deviations.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      )}
      {r ? <Singularities r={r} /> : null}
      {r ? <Toolchain r={r} /> : null}
      <Notes notes={model.notes} />
      <History h={model.history} />
    </article>
  )
}

/** The whole report for one snapshot: what the page shows and what the gallery renders. */
export function ReportDocument({ snap }: { snap: StudySnapshot }) {
  const results = snap.results
  return (
    <ReportBody
      model={reportModel(reportInputOf(snap))}
      run={results ? `Run ${formatDateTime(results.finishedAt)}` : null}
      stale={results?.stale === true ? personWords(results.staleReason ?? STALE_CHANGED) : null}
      figure={<ResultPlot snap={snap} />}
    />
  )
}

export interface ReportToolbarProps {
  readonly onBack: () => void
  /** The export control: `ExportReportMenu` on the live page, its view in the gallery. */
  readonly exportMenu: ReactNode
  /** The agent whose report.show opened this page; null when the person opened it. */
  readonly openedBy: Author | null
}

export function ReportToolbar({ onBack, exportMenu, openedBy }: ReportToolbarProps) {
  return (
    <div className="sticky top-0 z-10 flex h-11 items-center gap-1 border-b border-line bg-background px-3 print:hidden">
      <Button size="sm" variant="ghost" onClick={onBack}>
        <Icon name="arrow-left" size="sm" data-icon="inline-start" /> Study
      </Button>
      {openedBy === null ? null : (
        <span className="ml-2 flex items-center gap-1.5 text-sm">
          <AuthorBadge author={openedBy} focusable={false} />
          {authorName(openedBy)} opened the report
        </span>
      )}
      <span className="flex-1" />
      {exportMenu}
      <Button size="sm" variant="ghost" onClick={() => window.print()}>
        <Icon name="printer" size="sm" data-icon="inline-start" /> Print report
      </Button>
    </div>
  )
}

/**
 * The study report page: toolbar plus document. Prints black on white whatever the screen theme.
 */
export function ReportPage({ onBack }: { onBack: () => void }) {
  const snap = useSession((s) => s.snapshot)
  // Said while it is the latest thing that happened, as the workspace's activity pill would.
  const openedBy = useSession((s) => {
    const last = s.activity.at(-1)
    return last?.kind === "report-shown" ? last.by : null
  })
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <ReportToolbar onBack={onBack} exportMenu={<ExportReportMenu />} openedBy={openedBy} />
      {snap ? (
        <ReportDocument snap={snap} />
      ) : (
        <p className="flex items-center gap-2 p-8 text-dim">
          <Spinner label="Connecting" /> Connecting…
        </p>
      )}
    </div>
  )
}
