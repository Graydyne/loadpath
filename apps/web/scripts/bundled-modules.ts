import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { type Plugin, build } from "vite"

/*
 * Every file the production build takes code or assets from, as a JSON array of absolute paths
 * on stdout: the web app's half of the licence notices' input (packaging/src/bundle-inputs.ts).
 * It runs the real build with vite.config.ts and writes nothing. Three sources:
 *
 * - the modules in the output chunks (JavaScript, and CSS entry files);
 * - the files assets were copied from (the fonts);
 * - the files plugins read on their own and declare with addWatchFile: Tailwind inlines the CSS
 *   that styles.css imports (tailwindcss, tw-animate-css, shadcn's) and only declares it there.
 *   Rolldown has no getWatchFiles, so the plugin contexts' addWatchFile is wrapped to record them.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const requireFrom = (dir: string) => createRequire(join(dir, "package.json"))

/** The bundler's own helpers have virtual ids; their code comes from these packages. */
const VIRTUAL: readonly (readonly [prefix: string, from: string, pkg: string])[] = [
  ["\0vite/", root, "vite"],
  ["\0rolldown/", dirname(requireFrom(root).resolve("vite/package.json")), "rolldown"],
]

const fileOf = (id: string): string => {
  for (const [prefix, from, pkg] of VIRTUAL)
    if (id.startsWith(prefix)) return requireFrom(from).resolve(`${pkg}/package.json`)
  if (id.startsWith("\0"))
    throw new Error(`Unknown virtual module in the web build: ${id.slice(1)}`)
  return id.replace(/[?#].*$/, "")
}

const declared = new Set<string>()
const wrapped = new Set<object>()
/** Record every addWatchFile through this context's class (transform contexts have their own). */
const wrapAddWatchFile = (context: object) => {
  for (let p: unknown = Object.getPrototypeOf(context); p !== null; p = Object.getPrototypeOf(p)) {
    const proto = p as { addWatchFile?: (file: string) => void }
    if (wrapped.has(proto) || !Object.hasOwn(proto, "addWatchFile")) continue
    const original = proto.addWatchFile
    if (original === undefined) continue
    wrapped.add(proto)
    proto.addWatchFile = function (this: unknown, file: string) {
      declared.add(file)
      original.call(this, file)
    }
  }
}
const recorder: Plugin = {
  name: "loadpath:bundled-modules",
  enforce: "pre",
  buildStart() {
    wrapAddWatchFile(this)
  },
  transform() {
    wrapAddWatchFile(this)
  },
}

const output = await build({
  root,
  logLevel: "silent",
  build: { write: false },
  plugins: [recorder],
})
if (wrapped.size === 0) throw new Error("No plugin context has addWatchFile to record.")

const files = new Set<string>(declared)
for (const result of Array.isArray(output) ? output : [output]) {
  if (!("output" in result)) throw new Error("vite build returned a watcher")
  for (const item of result.output) {
    if (item.type === "chunk") for (const id of item.moduleIds) files.add(fileOf(id))
    else for (const from of item.originalFileNames) files.add(resolve(root, from))
  }
}
process.stdout.write(`${JSON.stringify([...files].toSorted())}\n`)
