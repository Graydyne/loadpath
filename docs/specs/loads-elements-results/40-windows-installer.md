# 40 · Windows installer: build, verify and sign

Refines PRD O5 for Windows (`packaging/WINDOWS-TEST.md` is today's state). Effort **M**
(build and verification); signing is a founder decision with its own lead time. Lane:
installers (independent of every code lane).

## 1. Goal and user story

- **Ravi**, a mechanical engineer on a company Windows 11 laptop, downloads `Loadpath Setup.exe`,
  installs it without admin rights, and opens it. Windows does not block it (signed), and the
  L-bracket study runs end to end.
- **An agent** on a Windows machine connects through MCP exactly as on macOS: the MCP server path
  and `LOADPATH_USER_DATA` work with Windows paths and accented folder names.

## 2. Legacy vs Loadpath route

Legacy desktop FEA on Windows: a multi-gigabyte installer, admin rights, a licence server, and a
solver that needs a separate MPI install. Loadpath: one per-user installer, offline, everything
bundled (ccx, Gmsh, Python), no admin rights, no licence server; the same app as on macOS.

## 3. Contracts

None. `packaging/src/solvers.ts` row for win-64 stays conda-forge ccx with SPOOLES and the
iterative solvers (no PaStiX on conda-forge win-64, and the licence block, 32 §6.4).

## 4. Study file changes

None. Study files already store paths relative to the study folder; a test confirms a study saved
on macOS opens on Windows and back (path separators, case).

## 5. Build

Today the Windows zip is built on a Mac (`packaging/src/build.ts --platform win-64`), and NSIS
was not built (makensis needs Rosetta on Apple silicon). Two routes, both on demand (no CI, per
the founder):

**Route 1, on a Windows machine** (preferred: it can also run the verification):

1. Windows 11 x64 (a physical PC, or a cloud VM; Windows 11 on ARM under emulation can build but
   is not a valid test of x64 behaviour).
2. Install Git, Bun (`packageManager` in `package.json`), Node 24 and micromamba.
3. `bun run ci:install`, `node packaging/src/build.ts` (stages the locked win-64 env from
   `packaging/env/locks/win-64.txt`), then `bun run dist --win nsis zip` in `apps/desktop`.
4. Run the verification (§9) on the same machine, then on a clean second user account.

**Route 2, on a GitHub-hosted runner, triggered by hand**: the existing
`.github/workflows/installers.yml` with `workflow_dispatch` only (the `push: tags` trigger is
removed until the founder wants CI); see 42. Same steps; artefacts uploaded; verification still
needs a person or an agent on a real Windows PC (the runner cannot show SmartScreen behaviour).

NSIS: electron-builder's NSIS target, per-user (`perMachine: false`), no admin. Size target:
under 400 MB installed (ccx, Gmsh, Python and numpy dominate; `build.ts` already trims).

## 6. Signing

**Without a signature**, Microsoft Defender SmartScreen shows "Windows protected your PC" and
the person must click More info, Run anyway; many company laptops forbid that. Signing options
(prices as published by the vendors in mid-2025; the founder should confirm current prices and
eligibility before choosing):

| Option                                                | What it is                                                                                                                                      | Cost                                                                          | SmartScreen                                                                          | Notes                                                                                                                                                    |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microsoft Artifact Signing (formerly Trusted Signing) | Microsoft-managed certificates in an HSM, signing through an Azure account; electron-builder supports it (`azureSignOptions`)                   | Basic tier about US$10/month (5,000 signatures); Premium about US$100/month   | Reputation builds per publisher identity, usually faster than a fresh OV certificate | Identity validation of the organisation; eligibility rules (organisation age, country, individual developers) have changed over time: check for Graydyne |
| OV code-signing certificate from a public CA          | Organisation-validated certificate; since June 2023 the key must live on a hardware token or cloud HSM (CA/Browser Forum baseline requirements) | about US$200–400/year, plus token or cloud HSM fees                           | Warnings until reputation builds from downloads                                      | Cloud HSM services (the CA's own) work from a build machine without a USB token                                                                          |
| EV code-signing certificate                           | Extended validation                                                                                                                             | about US$300–600/year                                                         | Since 2024 EV no longer grants immediate reputation (Microsoft changed this)         | Little advantage over OV now                                                                                                                             |
| Microsoft Store (MSIX)                                | Microsoft signs the package                                                                                                                     | individual and company developer accounts have a small or no registration fee | No SmartScreen prompt                                                                | A second package format and Store review; Electron supports MSIX via electron-builder `appx` target                                                      |
| Unsigned                                              | –                                                                                                                                               | –                                                                             | Warning every install                                                                | Acceptable for testers only                                                                                                                              |

Recommendation for the founder (not decided here): Artifact Signing if Graydyne is eligible, else
an OV certificate with a cloud HSM. Secrets are never in the repo; for Route 1 they live in the
build machine's credential store; for Route 2 in repository secrets (`WIN_CSC_LINK`,
`WIN_CSC_KEY_PASSWORD` today, or the Azure variables for Artifact Signing).

## 7. Results, verdict and trust impact

None, but the Windows build uses SPOOLES or iterative solvers (32), so 30's budget line for that
build applies, and the app's About panel names the solver build.

## 8. UI

None beyond installer branding (product name, icon, licence page showing GPL notices for the
bundled tools and `ATTRIBUTION.md`).

## 9. Verification

`packaging/WINDOWS-TEST.md`'s eight manual steps become a script an agent can run:
`node packaging/src/verify-windows.ts` (PowerShell-compatible), which checks the tools run (ccx,
Gmsh, Python with numpy and gmsh), imports `examples/l-bracket.step`, runs the study through the
app's MCP server, compares the verdict and peak stress with the macOS reference (±1 %), repeats
in a folder with an accented name, and reports timings. The SmartScreen and installer screens
remain a person's check, done once per signing change, using agent-desktop where it supports
Windows, otherwise by hand.

## 10. Tests

- `packaging/test/windows-paths.test.ts`: path handling with backslashes, spaces, accents and long
  paths (> 260 characters with the long-path manifest).
- The verification script itself on the first Route 1 build; its JSON report saved with the
  release.

## 11. Files touched and owned

`apps/desktop/electron-builder.*` (Windows target, signing hooks), `packaging/src/build.ts`
(Windows fixes found by the first real build), `packaging/src/verify-windows.ts`,
`packaging/WINDOWS-TEST.md`, `.github/workflows/installers.yml` (triggers only, with 42).

## 12. Dependencies and effort

None. **M**. Signing lead time: Artifact Signing identity validation or a CA's organisation
validation usually takes days to a few weeks.

## 13. Open questions

1. Which signing route, and is Graydyne eligible for Artifact Signing (organisation age and
   country)?
2. A Windows test machine: buy a small x64 PC, use a cloud Windows VM on demand, or rely on a
   tester?
3. Also publish to the Microsoft Store (MSIX)?
