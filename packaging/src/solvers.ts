/*
 * Which CalculiX each platform's installer ships, and so which linear solvers it has. This table
 * decides it: build.ts bundles from it, verify.ts, the afterPack hook and the bundled-solver test
 * check the built bundle against it, and the table in docs/exemplars/freecad-bundle.md must match
 * it (a test compares them).
 */
import type { Platform } from "./platform.ts"

/** CalculiX's linear solvers, as `@loadpath/contracts` names them (LINEAR_SOLVERS). */
export type BundledSolver = "pastix" | "spooles" | "iterative-scaling"

/** Whether installers may distribute a build. */
export type Licence =
  | { readonly status: "cleared"; readonly by: string }
  | { readonly status: "blocked"; readonly reason: string }

/**
 * May installers ship the PaStiX ccx? CalculiX's sources say GPL "version 2" with no "or later"
 * (ccx_2.24.c: "Free Software Foundation(version 2);"), and PaStiX is LGPL-3.0, which GPL-2.0-only
 * code cannot link and be distributed with unless CalculiX's author means "or later". The founder
 * decided to ship it while that question is put to the author (docs/specs/DECISIONS.md,
 * 2026-12-07); every installer carries the complete corresponding source (ccx-build.ts). Setting
 * this back to blocked switches every platform in PASTIX_SOURCE_PLATFORMS to conda-forge's
 * SPOOLES-only ccx (CI then drops its scripts/build-ccx-pastix.sh step).
 */
export const PASTIX_LICENCE: Licence = {
  status: "cleared",
  by: "founder decision 2026-12-07 (docs/specs/DECISIONS.md), while the CalculiX licence-version question is with its author",
}

/** Platforms scripts/build-ccx-pastix.sh builds on, each with locks in packaging/env/locks. */
export const PASTIX_SOURCE_PLATFORMS: readonly Platform[] = ["osx-arm64", "osx-64", "linux-64"]

/**
 * PaStiX platforms whose ccx has not been built yet, and why: the installer ships conda-forge's
 * SPOOLES ccx there meanwhile, so its licences and source offer are conda's. The script builds
 * on its own platform only; deleting an entry switches that platform to the PaStiX ccx.
 */
export const PASTIX_NOT_BUILT: Readonly<Partial<Record<Platform, string>>> = {
  "osx-64":
    "no x86_64 PaStiX ccx yet: scripts/build-ccx-pastix.sh builds it on an Intel Mac or under Rosetta, and none has run it",
}

export type CcxBuild =
  /** CalculiX 2.24 with PaStiX 6.4.0, built by scripts/build-ccx-pastix.sh from locked sources. */
  | { readonly kind: "pastix" }
  /** conda-forge's calculix from the platform's lock: SPOOLES and the iterative solvers. */
  | { readonly kind: "conda"; readonly why: string }

export const ccxBuildFor = (
  p: Platform,
  licence: Licence = PASTIX_LICENCE,
  notBuilt: Readonly<Partial<Record<Platform, string>>> = PASTIX_NOT_BUILT,
): CcxBuild => {
  if (!PASTIX_SOURCE_PLATFORMS.includes(p)) {
    return {
      kind: "conda",
      why: "conda-forge has no libpastix for win-64, and scripts/build-ccx-pastix.sh builds on macOS and Linux only",
    }
  }
  if (licence.status === "blocked")
    return { kind: "conda", why: `PaStiX build blocked: ${licence.reason}` }
  const pending = notBuilt[p]
  return pending === undefined ? { kind: "pastix" } : { kind: "conda", why: pending }
}

export const CCX_BUILDS: { readonly [P in Platform]: CcxBuild } = {
  "osx-arm64": ccxBuildFor("osx-arm64"),
  "osx-64": ccxBuildFor("osx-64"),
  "linux-64": ccxBuildFor("linux-64"),
  "win-64": ccxBuildFor("win-64"),
}

/** The solvers each kind of build has, fastest first: what `chooseSolver` picks when memory allows. */
export const SOLVERS: { readonly [K in CcxBuild["kind"]]: readonly BundledSolver[] } = {
  pastix: ["pastix", "spooles", "iterative-scaling"],
  conda: ["spooles", "iterative-scaling"],
}

export const bundledSolvers = (p: Platform): readonly BundledSolver[] => SOLVERS[CCX_BUILDS[p].kind]

/** Why no installer may ship a PaStiX ccx, or null when one may. */
export const pastixBundleRefusal = (licence: Licence = PASTIX_LICENCE): string | null =>
  licence.status === "cleared"
    ? null
    : `Installers may not ship the PaStiX ccx: ${licence.reason} (PASTIX_LICENCE in ` +
      `packaging/src/solvers.ts). Bundle conda-forge's ccx; build PaStiX for your own machine ` +
      `with scripts/setup-tools.sh --with-pastix.`
