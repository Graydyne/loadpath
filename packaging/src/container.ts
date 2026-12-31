/*
 * The Linux x64 machine for the installers a Mac cannot make itself, in Docker:
 *
 *   node packaging/src/container.ts release --platform linux-64|win-64 [--verify]
 *   node packaging/src/container.ts test-deb      # install the .deb on a clean Debian, test offline
 *   node packaging/src/container.ts shell         # a shell in the build machine, for debugging
 *
 * `release` copies this checkout (its tracked and unignored files, no .git) into a Docker volume
 * that keeps the caches between runs (node_modules, the conda envs, the PaStiX build, Electron),
 * installs the dependencies for Linux, and runs packaging/src/release.ts there. The installers and
 * the report land in this checkout's packaging/out, as a native build's do.
 *
 * `test-deb` is the clean install: Debian 12 with Node (the test's own runtime, not the app's),
 * the .deb installed by apt with its dependencies, then smoke.ts run with no network at all.
 *
 * On an Apple-silicon Mac every x86-64 instruction in these containers is emulated (OrbStack or
 * Docker Desktop): slower, and the evidence is "emulated x86-64 Linux", never "a Linux PC"
 * (packaging/PLATFORMS.md). Heavy: run it as `sh scripts/heavy.sh node packaging/src/container.ts ...`.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withTempDirSync } from "@loadpath/temp"
import { builtInstaller } from "./installers.ts"
import { GIT_HASH_ENV, INSTALLERS_DIR, desktopVersion } from "./release.ts"

const PACKAGING = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO = join(PACKAGING, "..")
const DOCKERFILE = join(PACKAGING, "container", "Dockerfile")
/** The caches the build machine keeps between runs. */
const VOLUME = "loadpath-release-work"
/** Debian 12 with Node 24, x86-64: the clean machine the .deb is installed on. */
const CLEAN_LINUX =
  "node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8"

/** The build machine's image: its tag names the Dockerfile it was built from. */
export const imageTag = (dockerfile: string): string =>
  `loadpath-release:${createHash("sha256").update(dockerfile).digest("hex").slice(0, 12)}`

/**
 * What `docker run` needs to run one command in the build machine: x86-64, the checkout read-only
 * at /src, the caches, this checkout's packaging/out for the results, threads capped.
 */
export const runArgs = (options: {
  readonly image: string
  readonly name: string
  readonly repo: string
  readonly gitHash: string
  readonly command: string
  readonly interactive?: boolean
}): readonly string[] => [
  "run",
  "--rm",
  ...(options.interactive === true ? ["-it"] : []),
  "--name",
  options.name,
  "--platform",
  "linux/amd64",
  "--cpus",
  "4",
  "-e",
  "OMP_NUM_THREADS=4",
  "-e",
  "JOBS=4",
  "-e",
  `${GIT_HASH_ENV}=${options.gitHash}`,
  "-v",
  `${options.repo}:/src:ro`,
  "-v",
  `${VOLUME}:/work`,
  "-v",
  `${join(options.repo, "packaging", "out")}:/work/repo/packaging/out`,
  options.image,
  "bash",
  "-c",
  options.command,
]

/**
 * Copy the checkout in (no .git; ignored files stay out, the caches with them, and --delete
 * drops what the checkout no longer has), then install the dependencies for Linux.
 */
export const SYNC = [
  "set -euo pipefail",
  "mkdir -p /work/repo",
  "rsync -a --delete --exclude=/.git --exclude=/packaging/out --filter=':- .gitignore' /src/ /work/repo/",
  "cd /work/repo",
  "bun install --frozen-lockfile",
].join(" && ")

const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

const docker = (args: readonly string[]) => {
  const r = spawnSync("docker", [...args], { stdio: "inherit" })
  if (r.error !== undefined) throw new Error(`docker could not start: ${r.error.message}`)
  return r.status ?? 1
}

const ensureImage = (): string => {
  const tag = imageTag(readFileSync(DOCKERFILE, "utf8"))
  const have = spawnSync("docker", ["image", "inspect", tag], { stdio: "ignore" }).status === 0
  if (!have) {
    const status = docker([
      "build",
      "--platform",
      "linux/amd64",
      "-t",
      tag,
      "-f",
      DOCKERFILE,
      dirname(DOCKERFILE),
    ])
    if (status !== 0) throw new Error(`The build machine's image did not build (exit ${status}).`)
  }
  return tag
}

const hostGitHash = (): string => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim()
  const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" })
  return `${head}${dirty.trim() === "" ? "" : "-dirty"}`
}

const inBuilder = (command: string, interactive = false): number => {
  mkdirSync(join(REPO, "packaging", "out"), { recursive: true })
  return docker(
    runArgs({
      image: ensureImage(),
      name: `loadpath-release-${process.pid}`,
      repo: REPO,
      gitHash: hostGitHash(),
      command,
      interactive,
    }),
  )
}

/**
 * What runs on the clean Debian, each step recorded and none stopping the others (the exit code
 * says whether all passed). Chromium as root in a container needs its sandbox off, and does not
 * start at all under QEMU, which the window steps say (smoke.ts windowChecks).
 */
export const DEB_TEST = [
  "fail=0",
  'step() { name=$1; shift; if "$@"; then echo "pass  $name"; else echo "FAIL  $name"; fail=1; fi; }',
  // The install itself: the command on PATH, the app where the .deb puts it.
  'step "deb install" test "$(readlink -f /usr/bin/loadpath)" = /opt/Loadpath/resources/cli/loadpath -a -x /opt/Loadpath/loadpath-desktop',
  'step "smoke deb" node /src/packaging/src/smoke.ts --cli /usr/bin/loadpath --platform linux-64 --app /opt/Loadpath/loadpath-desktop --report /out/smoke-deb.json',
  // The AppImage on the same machine: it runs without FUSE (extract and run) and draws.
  "appimage() { APPIMAGE_EXTRACT_AND_RUN=1 LOADPATH_SCREENSHOT=/tmp/appimage.png LOADPATH_USER_DATA=/tmp/appimage-user LOADPATH_STUDY_DIR=/tmp/appimage-studies ELECTRON_DISABLE_SANDBOX=1 timeout 600 xvfb-run -a /opt/Loadpath.AppImage --test-copy=17878 --no-sandbox --disable-gpu; test -s /tmp/appimage.png; }",
  // Under QEMU (no x86 "flags" in /proc/cpuinfo) Chromium's renderer does not start: say so.
  'if grep -q "^flags" /proc/cpuinfo; then step "appimage window" appimage; else echo "FAIL  appimage window   not verified: Chromium does not start under QEMU user-mode emulation"; fail=1; fi',
  // Removing the package takes the command away with it.
  "removed() { apt-get remove -y -qq loadpath >/dev/null && test ! -e /usr/bin/loadpath && test ! -L /usr/bin/loadpath && test ! -e /opt/Loadpath/loadpath-desktop; }",
  'step "deb remove" removed',
  "exit $fail",
].join("\n")

/** The .deb on a clean Debian, then smoke.ts with no network (the report in packaging/out). */
const testDeb = (): number => withTempDirSync("loadpath-deb-test-", (context) => testDebIn(context))

const testDebIn = (context: string): number => {
  const version = desktopVersion()
  const deb = builtInstaller(INSTALLERS_DIR, version, "deb")
  const image = builtInstaller(INSTALLERS_DIR, version, "appimage")
  if (deb === null || image === null)
    throw new Error(
      `No .deb or AppImage of ${version} in ${INSTALLERS_DIR}: run release --platform linux-64 first.`,
    )
  execFileSync("cp", [deb, join(context, "loadpath.deb")])
  execFileSync("cp", [image, join(context, "Loadpath.AppImage")])
  writeFileSync(
    join(context, "Dockerfile"),
    [
      `FROM ${CLEAN_LINUX}`,
      "COPY loadpath.deb /tmp/loadpath.deb",
      "COPY --chmod=755 Loadpath.AppImage /opt/Loadpath.AppImage",
      // apt resolves the app's libraries (GTK, NSS...); xvfb gives the window somewhere to draw.
      "RUN apt-get update -qq && apt-get install -y -qq /tmp/loadpath.deb xvfb xauth procps >/dev/null && rm -rf /var/lib/apt/lists/* /tmp/loadpath.deb",
      "",
    ].join("\n"),
  )
  const tag = `loadpath-deb-test:${process.pid}`
  try {
    if (docker(["build", "--platform", "linux/amd64", "-t", tag, context]) !== 0) return 1
    const out = join(REPO, "packaging", "out", "linux-64")
    mkdirSync(out, { recursive: true })
    return docker([
      "run",
      "--rm",
      "--name",
      `loadpath-deb-test-${process.pid}`,
      "--platform",
      "linux/amd64",
      "--network",
      "none",
      "--cpus",
      "4",
      "-e",
      "OMP_NUM_THREADS=4",
      "-v",
      `${REPO}:/src:ro`,
      "-v",
      `${out}:/out`,
      tag,
      "bash",
      "-c",
      DEB_TEST,
    ])
  } finally {
    spawnSync("docker", ["image", "rm", tag], { stdio: "ignore" })
  }
}

const main = () => {
  const [mode, ...rest] = process.argv.slice(2)
  if (!existsSync(DOCKERFILE)) throw new Error(`${DOCKERFILE} is missing.`)
  if (mode === "release") {
    const args = rest.map(shQuote).join(" ")
    process.exitCode = inBuilder(`${SYNC} && node packaging/src/release.ts ${args}`)
  } else if (mode === "test-deb") {
    process.exitCode = testDeb()
  } else if (mode === "shell") {
    process.exitCode = inBuilder(`${SYNC} && exec bash`, true)
  } else {
    throw new Error(
      "Usage: container.ts release --platform linux-64|win-64 [--verify] | test-deb | shell",
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
