# 42 · Building and verifying every platform on demand, without CI

Refines PRD O5's build matrix. The founder decided: no CI for now. Effort **S**. Lane:
installers.

## 1. Goal and user story

- **The founder** cuts a release by running one command per platform (or one hand-triggered
  workflow) and gets installers plus a verification report for each, without any job running on
  pushes.
- **An agent** asked "build the Windows and Intel installers" knows the exact commands, where the
  artefacts land, and what "verified" means.

## 2. Legacy vs Loadpath route

Not a product feature; the "legacy" route here is a CI pipeline that runs on every push and
costs money and attention before the product needs it. Loadpath keeps the same matrix as
scripts and a hand-triggered workflow, so turning CI on later is a trigger change, not a rewrite.

## 3. Contracts

`packaging/src/release.ts` (new), one entry point:

```
node packaging/src/release.ts --platform osx-arm64|osx-64|win-64|linux-64 [--sign] [--verify]
```

It runs `build.ts`, `dist` (or `dist:release` with `--sign`), and the platform's verification
(`verify-arch.ts` and the Rosetta run for osx-64, 41; `verify-windows.ts` on Windows, 40; a Linux
AppImage smoke run), with the installers in `packaging/out/installers/` (shared, so the two Mac
arches' update feeds merge), then writes `packaging/out/<platform>/report.json`
`{ version, gitHash, platform, signed, artefacts: [{file, sha256, bytes}], checks: [{name, ok,
detail}], timings }`.

## 4. Study file changes

None.

## 5. The matrix

| Platform  | Where it is built                                      | Where it is verified                                 | Solver build                                             |
| --------- | ------------------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------- |
| osx-arm64 | the development Mac                                    | the development Mac                                  | PaStiX locally only; SPOOLES in installers while blocked |
| osx-64    | the development Mac (cross) or `macos-15-intel` runner | Rosetta on the dev Mac; a real Intel Mac per release | SPOOLES / iterative                                      |
| win-64    | a Windows PC or VM, or `windows-latest` runner         | a Windows PC (40 §9)                                 | SPOOLES / iterative                                      |
| linux-64  | `ubuntu-22.04` runner or a Linux VM (oldest glibc)     | a Linux VM                                           | SPOOLES / iterative                                      |

`.github/workflows/installers.yml`: drop the `push: tags` trigger; keep `workflow_dispatch` with
a `platforms` input (default: all) and a `sign` input (default false). The jobs call
`release.ts` so local and hosted builds are the same code. The workflow header's "STATUS: a
sketch" note is replaced by the date and result of each platform's last real run.

`.github/workflows/ci.yml` (the checks, the tests and, when asked, the benchmarks) starts by hand
too. Its header has the lines that would make it run on every push and pull request.

## 6. Solver deck

None.

## 7. Results, verdict and trust impact

Every platform's verification runs the same L-bracket study and compares verdict and peak with
the reference within 1 %, so a platform whose solver build differs is caught.

## 8. UI

None.

## 9. Verification

The first use of `release.ts` on each platform is the verification of this spec; its four
`report.json` files are attached to the release.

## 10. Tests

- `packaging/test/release.test.ts`: argument parsing, the report shape, and that a failed check
  makes the command exit non-zero.

## 11. Files touched and owned

`packaging/src/release.ts`, `.github/workflows/installers.yml` (triggers and inputs), the
"Release builds" section of `apps/desktop/README.md` (existing docs, not a new file).

## 12. Dependencies and effort

40 and 41 supply the per-platform verification scripts; this spec can land first with stubs that
report "not verified". **S**.

## 13. Open questions

1. Linux: ship an AppImage in the first public release, or macOS and Windows only?
2. GitHub-hosted runners for the hand-triggered builds (minutes are free for public repositories;
   Loadpath will be open-sourced) or local machines only until then?
