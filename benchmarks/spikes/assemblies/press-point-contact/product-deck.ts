// Runs the pending hertz-sphere-flat study through the product and keeps its deck in the scratch
// folder (run-N/pass1/job.inp), the starting point of this spike. From benchmarks/:
//   node --import tsx spikes/assemblies/press-point-contact/product-deck.ts <scratch dir> [mesh size]
import { createSession, resolveTools } from "@loadpath/server"
const scratch = process.argv[2] ?? "/tmp/press"
const steel = { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" }
const plane = (normal: string, near: number[]) => ({
  query: { kind: "plane", normal, near, count: 1 },
})
const script: unknown[] = [
  { cmd: "geometry.import", path: `${process.cwd()}/../examples/hertz-sphere.step` },
  { cmd: "material.assign", custom: steel, target: "body1" },
  { cmd: "material.assign", custom: steel, target: "body2" },
  { cmd: "contact.set", kind: "contact", between: ["body1", "body2"] },
  { cmd: "support.add", kind: "fixed", target: plane("-Z", [10, 10, -20]), name: "Base" },
  { cmd: "support.add", kind: "sliding", target: plane("-X", [0, 10, -10]), name: "Block x" },
  { cmd: "support.add", kind: "sliding", target: plane("-Y", [10, 0, -10]), name: "Block y" },
  { cmd: "support.add", kind: "sliding", target: plane("-X", [0, 5, 10]), name: "Sphere x" },
  { cmd: "support.add", kind: "sliding", target: plane("-Y", [5, 0, 10]), name: "Sphere y" },
  {
    cmd: "load.add",
    kind: "force",
    target: plane("+Z", [5, 5, 20]),
    value: "250 N",
    direction: "-Z",
    name: "Press",
  },
  { cmd: "mesh.refine", around: { center: [0, 0, 0], radius: "1 mm" }, size: "0.08 mm" },
  { cmd: "mesh.set", size: process.argv[3] ?? "4 mm" },
]
const session = createSession({
  workDir: process.cwd(),
  scratchDir: scratch,
  tools: resolveTools(),
})
const who = { kind: "agent", name: "press-spike" } as const
for (const s of script) {
  const r = await session.execute(s, who)
  if (!r.ok) {
    process.stdout.write(`FAIL ${JSON.stringify(s)} ${JSON.stringify(r.error)}\n`)
    process.exit(1)
  }
}
const ran = await session.execute({ cmd: "study.run" }, who)
process.stdout.write(`${JSON.stringify(ran.ok ? ran.value : ran.error, null, 1)}\n`)
process.exit(0)
