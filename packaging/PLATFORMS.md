# Platforms

What each Loadpath build is, where it was built, and what has been run on it. "Verified" here
means a check ran and passed, and each row says on what: **native** hardware, an **emulated**
x86-64 CPU, or **Wine**. A check that did not run says "not verified", never "should work".

All builds come from one Apple-silicon Mac (M5 Pro, macOS 27.2). The Linux and Windows ones are
built and tested in an x86-64 Linux container on it: Docker in OrbStack, which runs x86-64 code
with QEMU user-mode emulation (`ps` in the container shows every process as `[qemu] ...`), since
the Mac has no Rosetta. Emulation proves the binaries and the packaging; it does not prove a real
x86-64 PC (CPU features, GPU drivers, a desktop session), and it is several times slower, so no
timing here says anything about speed on real hardware.

## The builds

| Platform    | Files                                                                | Built on                                       | CalculiX (linear solvers)                                                    | Signed                                       | Updates itself                     |
| ----------- | -------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------- |
| macOS arm64 | `Loadpath-<v>-arm64.dmg`, `.zip`                                     | the Mac, natively                              | 2.24, PaStiX build: PaStiX, SPOOLES, iterative                               | Developer ID, notarised (`--sign`)           | yes, from GitHub releases (signed) |
| Linux x64   | `Loadpath-<v>-x86_64.AppImage`, `loadpath_<v>_amd64.deb`             | emulated x86-64 Ubuntu 22.04 container         | 2.24, PaStiX build (built in the same container): PaStiX, SPOOLES, iterative | no (Linux packages are not code-signed)      | no: "updates itself on macOS only" |
| Windows x64 | `Loadpath-Setup-<v>-x64.exe` (NSIS), `Loadpath-<v>-x64-portable.exe` | emulated x86-64 Ubuntu 22.04 container, Wine 6 | 2.24, conda-forge build: SPOOLES, iterative (no PaStiX)                      | no: SmartScreen warns (founder's to arrange) | no: "updates itself on macOS only" |

Every installer carries Gmsh 4.15.2 and Python 3.12 with numpy and the gmsh module, all from the
platform's conda-forge lock (`packaging/env/locks/<platform>.txt`), run as separate processes,
never linked into the app. The licences of every bundled file, the GPL and LGPL texts, the
recipes and a written source offer are in `resources/tools/licenses` and
`resources/licenses/SOURCE-OFFER.txt`; the PaStiX builds also carry the exact CalculiX and PaStiX
source tarballs they were built from (`packaging/src/ccx-build.ts`). The afterPack hook refuses
an installer whose tools differ from their manifest, lack a licence, or ship another solver set
than `packaging/src/solvers.ts` names for the platform.

## What has run, and on what

The 0.1.8 builds of 2026-12-10: Linux from commit `94f06cd`, Windows and macOS from `aa76fd6`
(the same packaging, with main merged), each tree holding only uncommitted docs and test scripts
that no installer carries. Every Linux and Windows result ran under QEMU's x86-64 emulation on
the Mac; none ran on an x86-64 PC. "Not verified" is a check that could not run there. The
reports are `packaging/out/<platform>/report.json` and the `smoke-*.json` beside them.

| Check                                                                                                              | macOS arm64 (native)                                                               | Linux x64 (emulated)                                                                                                                | Windows x64 (emulated, Wine 6)                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installer builds; afterPack: tools match their manifest, every file licensed, the platform's solvers               | pass: DMG and zip, 187 Mach-O files all arm64                                      | pass: AppImage and .deb, PaStiX ccx built in the container                                                                          | pass: NSIS installer (Wine 6 made its uninstaller) and portable .exe                                                                                                                                                                      |
| The bundle's tools run with an empty environment: ccx, gmsh, Python meshing the L-bracket                          | pass                                                                               | pass                                                                                                                                | ccx.exe solves the solver probe with SPOOLES and the iterative solver to −3.029279E−02, the value the Linux and macOS builds give, and has no PaStiX; gmsh.exe 4.15.2; **Python not verified** (Wine 6 lacks a UCRT function numpy calls) |
| Installed from the package on a clean system with no network                                                       | n/a (DMG)                                                                          | pass: Debian 12 with only Node, `apt install ./loadpath_0.1.8_amd64.deb` pulled the app's libraries, then every check below offline | **not verified**: the NSIS install aborts in Wine 6 (exit 2)                                                                                                                                                                              |
| `loadpath --version`; `loadpath doctor` finds ccx (with PaStiX where shipped), gmsh, Python                        | pass                                                                               | pass (AppImage and .deb)                                                                                                            | **not verified**: Electron 45 does not start in Wine 6                                                                                                                                                                                    |
| Robot arm link solves to its pin, 3.7187 ±1 %                                                                      | pass: 3.7187, PaStiX                                                               | pass: 3.7313 (Ubuntu 22.04), 3.7374 (Debian 12), PaStiX                                                                             | not verified (as above)                                                                                                                                                                                                                   |
| L-bracket solves to its pin, 4.4434 ±1 %                                                                           | pass: 4.4434, PaStiX                                                               | **fail: 4.3785 (−1.46 %)**, both systems, PaStiX; 4.4157 (−0.54 %) from source with the tie fix, see below                          | not verified (as above)                                                                                                                                                                                                                   |
| `loadpath report` writes the HTML report of the saved L-bracket study                                              | pass: 1.89 MB                                                                      | pass (.deb): 1.55 MB                                                                                                                | not verified (as above)                                                                                                                                                                                                                   |
| `loadpath mcp --headless` lists its 21 tools, opens the saved study by its path, solves it to the CLI's own result | pass                                                                               | pass (.deb)                                                                                                                         | not verified (as above)                                                                                                                                                                                                                   |
| Ctrl-C mid-solve stops the run, and every ccx, gmsh and Python it started                                          | pass (during Python)                                                               | pass (AppImage: during ccx; .deb: during Python)                                                                                    | not verified (as above)                                                                                                                                                                                                                   |
| No tool process left at the end                                                                                    | pass                                                                               | pass                                                                                                                                | not verified (as above)                                                                                                                                                                                                                   |
| Paths with spaces and accents: work in "Loadpath smoke/Pièce José", report "rapport été.html", HOME "home été"     | pass                                                                               | pass (every check above ran there)                                                                                                  | unit tests only (cmd quoting, `Z:\` paths, config paths under `C:\Users\José Ñ`)                                                                                                                                                          |
| The window opens and draws (smoke-mode screenshot)                                                                 | pass (from the DMG)                                                                | **not verified**: Chromium's renderer does not start under QEMU                                                                     | **not verified**: needs a Windows PC                                                                                                                                                                                                      |
| Uninstall removes the app and the `loadpath` command                                                               | n/a                                                                                | pass: `apt-get remove loadpath` took the app and `/usr/bin/loadpath` away                                                           | not verified (no install)                                                                                                                                                                                                                 |
| Signed                                                                                                             | 0.1.8 release: Developer ID, notarised; this build: unsigned (`dist`, never signs) | n/a                                                                                                                                 | no                                                                                                                                                                                                                                        |
| Updates itself                                                                                                     | signed releases only, from GitHub (MACOS.md)                                       | off, and says so (unit-tested)                                                                                                      | off, and says so (unit-tested)                                                                                                                                                                                                            |

The macOS column is this branch's unsigned build, run natively from its DMG by
`release.ts --verify`, and `smoke.ts` against the same DMG's command.

### The L-bracket on Linux was 1.46 % off its pin (fixed in the method)

The robot arm link agreed with macOS to 0.34 %, but the L-bracket's safety factor on Linux x86-64
was 4.3785 against the pin of 4.4434 (peak von Mises 55.11 against 54.308 MPa), outside the 1 %
cross-platform tolerance in `benchmarks/sample-verdicts.json`. The tolerance was not loosened.
Why, from the singularity check's own choices on both machines:

1. Gmsh 4.15.2 and OCCT 8.0.2 (the same conda-forge versions on both) mesh the part slightly
   differently on x86-64 and arm64: 27,878 nodes on Linux against 27,643 on macOS at the same
   1.95 mm size. The imported geometry is identical to every printed digit.
2. The bracket is symmetric, so its hot spots are near ties: the two bolt holes read 92.66 and
   92.65 MPa on Linux, 91.9 and 88.4 on macOS, and beside each hole the top and the underside
   of the 5 mm base read within a few percent of each other. The third spot, ranked by stress,
   was the top of the base (f5) on macOS and the underside (f3) on Linux.
3. Refining that whole face fitted the node budget on macOS and not on Linux, and the trusted
   peak's own refinement was skipped on both because that face "covered" it. So the place the
   verdict was read was refined to 1.3 mm on macOS and not at all on Linux: 26,001 elements
   against 19,339.

The same happens on one machine with the faces numbered differently
(`examples/rematch/l-bracket--reordered.step` read 4.5636 here), so it was a robustness bug in
the method, not a packaging fault. Since the tie fix (docs/RESULTS-METHOD.md, "Ties") every
choice takes near-equal spots whole and every place the verdict may be read is refined to a
quarter of the exclusion distance: the bracket reads 4.4397 on macOS, 4.4325 with its faces
renumbered and 4.4157 on Linux x86-64 (in the build machine, from source, under QEMU), 0.54 %
apart. `apps/server/test/numbering-independence.test.ts` holds the two numberings to the 1 %
tolerance on every platform.

The robot arm shows the per-system effect at a smaller scale: 3.7313 in the Ubuntu 22.04 build
container and 3.7374 on Debian 12, the same build on two Linux systems (their glibc maths
libraries differ), both within the pin. "One machine gives these numbers to every digit" holds
per system, not per build.

## What needs a real machine

Nothing below has run anywhere yet. Each is a step in a script a person can follow.

**Windows 10 or 11 on an x86-64 PC** ([WINDOWS-TEST.md](WINDOWS-TEST.md), about 15 minutes).
Under emulation only the bundled ccx.exe and gmsh.exe ran, so everything else is open:

- The installer (per-user, into `%LOCALAPPDATA%\Programs\loadpath`) and the portable app, under
  SmartScreen, unsigned; the uninstaller.
- The app itself: the window, title bar, menus, file dialogs; and its `loadpath.cmd` command,
  which runs `Loadpath.exe` as Node (Electron 45 did not start in Wine 6).
- The bundled Python with numpy and gmsh (Wine 6 lacks a UCRT function numpy calls), so meshing.
- The two samples to their pins with SPOOLES, the report, MCP, Stop and quit mid-run with
  `taskkill /T /F` on the tool tree, and no ccx, gmsh or Python left afterwards. On a PC with Node
  and this repository, `node packaging/src/smoke.ts --cli "%LOCALAPPDATA%\Programs\loadpath\resources\cli\loadpath.cmd" --platform win-64`
  runs all but Stop (Node cannot send a console program Ctrl-C).
- The agent token's ACL (`icacls`).
- An agent connected through `cmd /d /c "...\loadpath.cmd" mcp`, in Claude Desktop (the download
  and the Microsoft Store build, whose config may live elsewhere), Cursor and Claude Code.
- A user profile whose path has spaces and accents (`C:\Users\José Ñ`), and paths over 260
  characters.
- Solve times with SPOOLES on a real CPU, against the macOS PaStiX build.

**Linux on an x86-64 PC** (a desktop session, not a container):

- The window, on a real display and GPU with Chromium's sandbox on (it did not start under
  emulation at all).
- The L-bracket's verdict on real hardware (above), and the AppImage's and .deb's samples there.
- The .deb on Ubuntu 22.04 and 24.04 desktops (its script installs AppArmor's profile for the
  sandbox there), and the AppImage on a desktop with FUSE (the test used extract-and-run).
- The oldest glibc the build runs on: only Debian 12 (glibc 2.36) and Ubuntu 22.04 (2.35) ran it.
- Solve times with PaStiX on a real CPU.

The Linux `loadpath` command runs the app's own executable, which links GTK, NSS, ALSA and GBM
even with no window: the .deb installs them, but the AppImage's command needs them present (a
desktop has them; a bare server does not).

**An Intel Mac** for the osx-64 build (packaging/MACOS.md, "Intel Macs"); unchanged by this work.

## What the founder needs to arrange

- **Windows code signing**: the certificate or Microsoft Artifact Signing account
  (docs/specs/DECISIONS.md). Until then SmartScreen warns on every download. No account or
  credential was made for this.
- **A Windows PC and a Linux desktop** (or a person with each) for the steps above, once per
  release until they are automated there.
- **Updates on Windows and Linux**: electron-updater can update the NSIS install and the
  AppImage from GitHub releases (`latest.yml`, `latest-linux.yml`), but an unsigned Windows
  update is not something to ship, so both stay off ("Loadpath updates itself on macOS only,
  for now", `apps/desktop/src/updates/updates.ts`) until signing is decided.

## Building them

```sh
sh scripts/heavy.sh node packaging/src/release-all.ts          # all three, into packaging/out/installers
sh scripts/heavy.sh node packaging/src/container.ts release --platform linux-64 --verify
sh scripts/heavy.sh node packaging/src/container.ts test-deb   # the .deb on a clean Debian, offline
sh scripts/heavy.sh node packaging/src/container.ts release --platform win-64 --verify
```

The container's image is `packaging/container/Dockerfile`: Ubuntu 22.04 pinned by digest, with
Ubuntu's Wine 6 (WineHQ's Wine 8, 9 and 11 fail to start under QEMU's emulation), and Node, Bun and micromamba
pinned by version and hash. Its caches (node_modules, the
conda envs, the Linux PaStiX build, Electron) live in the Docker volume `loadpath-release-work`;
`docker volume rm loadpath-release-work` frees them. Nothing is published: each run writes
`packaging/out/<platform>/report.json` (and the smoke reports beside it), and a person uploads
the release after reading them, with `packaging/out/installers/SHA256SUMS`.

That folder holds one version: each build first deletes the installers, feeds and checksums another
version left there (`packaging/src/installers.ts`), and the checks open an installer by its full
name, version included. The same version's files from the other platforms stay.

## Licences in each package

Every package (the macOS DMG and zip, the Linux AppImage and .deb, the Windows installer and
portable exe) carries the same licence files, from the same build steps:

- `resources/licenses/`: Loadpath's `LICENSE-MIT`, `LICENSE-APACHE` and `NOTICE`;
  `THIRD-PARTY-LICENSES.txt` (every native component and npm package, with licence texts);
  `SOURCE-OFFER.txt` (the written offer and where each copyleft component's source is); and
  `Geist-OFL.txt`.
- `resources/tools/licenses/<component>/`: each native component's licence texts, and for the
  copyleft ones its build recipe. CalculiX's folder holds its complete corresponding source on
  macOS and Linux (the CalculiX and PaStiX tarballs, the build script, both patches and the lock
  files); conda-forge components carry their recipe, which names the exact source tarball and its
  hash. `index.json` says which files each component covers.
- Electron's `LICENSE.electron.txt` and Chromium's `LICENSES.chromium.html`: in
  `Contents/Resources` on macOS, beside the executable elsewhere (electron-builder puts them
  there).

`packaging/src/package-notices.ts` names what must be there: those files, and licence entries
with their texts for CalculiX, Gmsh and its Python API, OpenCASCADE, OpenBLAS, SPOOLES and Python,
plus PaStiX, SPM and Scotch where the PaStiX ccx ships. The afterPack hook checks the app folder
before it is packed, and `release.ts --verify` checks every finished package again: the mounted
DMG and the zip, the extracted AppImage and the unpacked .deb (`dpkg-deb`), the installed app
under Wine and the unpacked portable exe (`7z`, in the container image). A package that cannot be
opened here fails its check and says so.

What the licences ask, as read by engineers, not lawyers (to be reviewed by one):

| Component                                      | Licence                                   | Asks for                                                                          |
| ---------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| CalculiX 2.24                                  | GPL-2.0-only (its headers)                | the GPL text; the complete source with the binary, or a written offer for 3 years |
| Gmsh 4.15 and its Python API                   | GPL-2.0-or-later with a linking exception | the same as CalculiX                                                              |
| PaStiX 6.4 (macOS, Linux)                      | LGPL-3.0-or-later                         | the LGPL and GPL-3 texts; its source; a way to relink ccx with another PaStiX     |
| SPM (macOS, Linux), Scotch                     | CeCILL-2.0, CeCILL-C                      | the licence text; source, as the GPL asks                                         |
| OpenCASCADE, libquadmath, FLTK, cairo and more | LGPL                                      | the text; the source or an offer; replaceable shared libraries                    |
| GCC runtime libraries                          | GPL-3.0 with the runtime exception        | the text                                                                          |
| SPOOLES                                        | public domain                             | nothing; credited anyway                                                          |
| OpenBLAS, ARPACK, hwloc, HDF5, Python, numpy   | BSD, PSF and similar                      | the licence text and copyright notices                                            |
| Electron and Chromium                          | MIT, BSD and others (ffmpeg LGPL-2.1)     | their notices, which electron-builder ships                                       |
