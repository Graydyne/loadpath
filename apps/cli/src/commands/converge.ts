import type { Host } from "@loadpath/tools"
import { commandInput, staticSummaryOf } from "@loadpath/contracts"
import { formatMeshStudy, formatSummary } from "@loadpath/text"
import { Result } from "effect"
import {
  EXIT,
  HEADLESS_FLAG,
  defaultAuthor,
  report as fail,
  start,
  toolFailure,
  usage,
} from "../cli.ts"
import { openStudy } from "../place.ts"
import { runStudy } from "../study.ts"

const CONVERGE_HELP = `Usage: loadpath converge <study.loadpath.json> [--region peak] [--finer] [--json | --human]

Open a study, run it, then solve it on two coarser meshes made from the same size field and say
whether its numbers are mesh independent: the peak stress, safety factor and largest displacement
on three meshes, with an error band from the Grid Convergence Index where they converge. The
verdict is still judged on the run's own mesh. The study file is not changed.

Options:
  --region peak   Coarsen only a ball round the weakest spot (peak stress and safety factor only)
  --finer         Use two finer meshes instead (slower; capped at 8 times the run's nodes)
  --headless      Run in this process, without the Loadpath app (CI, batch work)

Exit code 1 if the run is refused or no study could be made.`

export const converge = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    { region: { type: "string" }, finer: { type: "boolean" }, ...HEADLESS_FLAG },
    "converge",
    CONVERGE_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  if (file === undefined)
    return fail(
      out,
      usage(
        "loadpath converge needs a study file.",
        "Run `loadpath converge --help` for the usage.",
      ),
    )
  const command = commandInput("study.converge", {
    ...(values.region === undefined ? {} : { region: values.region }),
    ...(values.finer === true ? { finer: true } : {}),
  })
  if (Result.isFailure(command)) return fail(out, toolFailure(command.failure))
  const study = await openStudy(host, {
    command: "converge",
    file,
    author: defaultAuthor(undefined),
    headless: values.headless === true,
    out,
  })
  if (Result.isFailure(study)) return fail(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
  const ran = await runStudy(host, study.success, out)
  if (Result.isFailure(ran)) return fail(out, toolFailure(ran.failure))
  out.note("loadpath: solving two more meshes for the mesh study")
  const converged = await study.success.client.run(command.success)
  if (Result.isFailure(converged)) return fail(out, toolFailure(converged.failure))
  const summary = converged.success
  const meshStudy = staticSummaryOf(summary)?.meshStudy
  out.text(formatSummary(summary, { forAgent: false }))
  if (meshStudy !== undefined) out.text(formatMeshStudy(meshStudy))
  const made = meshStudy !== undefined && meshStudy.meshes.length > 0
  out.result({ ok: made, summary })
  return made ? EXIT.ok : EXIT.failed
}
