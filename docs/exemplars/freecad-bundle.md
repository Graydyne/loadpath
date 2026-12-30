# FreeCAD-Bundle as an exemplar for offline installers

FreeCAD-Bundle (LGPL-2.1) builds FreeCAD's macOS DMG, Linux AppImage and Windows 7z from a
conda-forge environment, including the same CalculiX and Gmsh we ship. It is the closest open
precedent for PRD goal O5 (offline installers with the solver and mesher bundled). We borrow
steps and patterns only; no file was copied.

Studied: `github.com/FreeCAD/FreeCAD-Bundle` at `5654b0e` (2026-05-02): `conda/osx/create_bundle.sh`,
`conda/scripts/fix_macos_lib_paths.py`, `conda/osx/macos_sign_and_notarize.zsh`,
`conda/osx/entitlements.plist`, `conda/osx/launcher/FreeCAD.cpp`, `conda/osx/dmg_settings.py`,
`conda/linux/create_bundle.sh`, `conda/linux/AppDir/AppRun`, `conda/win/create_bundle.bat`,
`conda/win/ssl-patch.py`, `.github/workflows/freecad_bundle.yml`.

Our pipeline is `packaging/` (TypeScript, run with Node 24; `bun run --cwd packaging test`).

## Summary

| Step                | FreeCAD-Bundle                                                                                          | Loadpath                                                                                                                                   | Verdict                       |
| ------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| Environment         | `mamba create --copy` from a loose spec (`python=3.11`, `freecad[*dev]`, ...) on every CI run           | `environment.yml` solved once per platform into explicit lock files (URL + md5); installers build from the lock only                       | Ours is stricter              |
| Trim                | Delete `include/`, `*.a`, `__pycache__`, `conda-meta`; keep a hand-listed `bin/`                        | Keep only the native closure of ccx, gmsh, Python and libgmsh, read from the binaries; Python stdlib minus tests, GUIs and installers      | Adopt theirs, then go further |
| rpaths, names       | `fix_macos_lib_paths.py`: delete absolute LC_RPATHs, make LC_REEXPORT_DYLIB `@rpath/`, re-sign ad hoc   | Same two fixes for Mach-O (plus absolute LC_LOAD/LC_ID), `$ORIGIN` for ELF, then re-resolve the closure inside the bundle and fail if open | Adopt theirs + a proof step   |
| Duplicate libraries | Not handled (libblas, libcblas, liblapack ship as three OpenBLAS copies, or as symlinks)                | One file, loaders rewritten to its name (`install_name_tool -change`, `patchelf --replace-needed`)                                         | Ours (saves 26 MB)            |
| Python              | Launcher sets `PYTHONHOME`, `PYTHONPATH`, `SSL_CERT_FILE`, ...; Windows patches `ssl.py`                | No env vars: conda's relocatable layout lets `bin/python` find its stdlib; our mesher already passes `PYTHONDONTWRITEBYTECODE`             | Keep ours                     |
| macOS signing       | Sign every dylib, .so and executable, then the app; hardened runtime; `disable-library-validation`      | electron-builder signs all Mach-O in the app with the same entitlements file (`packaging/macos/entitlements.plist`)                        | Adopt the entitlements        |
| Notarisation        | `notarytool submit --wait` with a keychain profile, then `stapler staple`                               | electron-builder's notarize integration, credentials from env vars (API key preferred)                                                     | Same steps, tool does it      |
| DMG                 | `dmgbuild` with an Applications symlink, then `shasum -a 256`                                           | electron-builder `dmg` target (its `dmgbuild`, downloaded once and cached) with a custom window, see `packaging/MACOS.md`; sha256 on CI    | Same shape                    |
| Linux               | `appimagetool` (zstd -22), `AppRun` sets `PYTHONHOME` and fonts; GPG signature; zsync updates           | electron-builder AppImage + deb, tools under `resources/tools` with `$ORIGIN` rpaths                                                       | Untested                      |
| Windows             | robocopy Python, DLLs and every `Library\bin\*.dll` into a flat `bin\`; 7z archive                      | Keep the conda layout, but move MinGW runtime DLLs next to `ccx.exe`/`gmsh.exe` (their trick, scoped); NSIS installer                      | Untested                      |
| CI                  | One matrix job per OS (win, mac arm64, mac x64, linux x64, linux arm64), Miniforge, upload to a release | `.github/workflows/installers.yml`: same matrix minus linux arm64, micromamba, lock cache, verify before and after packaging               | Sketch, untested              |
| Proof               | None in the scripts                                                                                     | `packaging/src/verify.ts`: clean-env runs and the l-bracket solve; `afterPack` hash check before signing                                   | Ours                          |

## Solver per platform

Each installer ships one CalculiX. Where `scripts/build-ccx-pastix.sh` builds (macOS and Linux),
it is the PaStiX build, which also has SPOOLES and the iterative solvers as fallbacks; Windows
ships conda-forge's, SPOOLES then iterative scaling. The founder decided to ship PaStiX on
2026-12-07 (`docs/specs/DECISIONS.md`) while an open question is put to CalculiX's author:
`ccx_2.24.c` says "Free Software Foundation(version 2);", and 1142 of CalculiX's 1176 source files
say "version 2" with no "or any later version". Read that way, CalculiX is GPL-2.0-only, and
statically linking LGPL-3.0 PaStiX into it and distributing the result is a combination the FSF
lists as incompatible. conda-forge's metadata says GPL-2.0-or-later; the bundle credits CalculiX
as GPL-2.0-only and says so.

`packaging/src/solvers.ts` holds this table. `PASTIX_LICENCE` there is `cleared`, naming that
decision; setting it back to `blocked` is the one-line change that makes `build.ts`, `verify.ts`
and electron-builder's `afterPack` refuse a PaStiX ccx and puts every platform on conda-forge's.
`packages/solver-calculix/test/bundled-solvers.test.ts` checks the built bundle against the
table, and a test fails when this copy disagrees.

| Platform  | Installer               | CalculiX build       | Linear solvers (fastest first)     | Why not PaStiX                                                                                                        |
| --------- | ----------------------- | -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| osx-arm64 | macOS arm64 DMG         | PaStiX build         | PaStiX, SPOOLES, iterative scaling |                                                                                                                       |
| osx-64    | macOS x64 DMG           | conda-forge calculix | SPOOLES, iterative scaling         | no x86_64 PaStiX ccx yet: scripts/build-ccx-pastix.sh builds it on an Intel Mac or under Rosetta, and none has run it |
| linux-64  | Linux x64 AppImage, deb | PaStiX build         | PaStiX, SPOOLES, iterative scaling |                                                                                                                       |
| win-64    | Windows x64 NSIS, .exe  | conda-forge calculix | SPOOLES, iterative scaling         | conda-forge has no libpastix for win-64, and scripts/build-ccx-pastix.sh builds on macOS and Linux only               |

conda-forge's calculix links SPOOLES 2.2 statically. `packaging/src/licenses.ts` reads the exact
SPOOLES build from the package's rendered recipe and credits it (public domain, netlib's
statement) next to CalculiX in every bundle, Windows included; a recipe that does not name it
fails the build.

**The memory guard still falls back.** The app, CLI and benchmarks pick PaStiX from the bundled
or `.tools/ccx-pastix` build with no setting, and fall back to SPOOLES, then iterative scaling,
when the PaStiX estimate (`estimatePastixBytes`) does not fit.

The PaStiX build is `scripts/build-ccx-pastix.sh`: CalculiX 2.24 and PaStiX 6.4.0 from their
release tarballs (sha256-pinned; `scripts/pinned-source.sh` takes a verified local copy before it
downloads, and keeps it in `.tools/ccx-pastix-source`), with Loadpath's patches (CalculiX LDL^T, PaStiX GMRES stall),
compiled and linked against conda-forge libraries installed from
`packaging/env/locks/ccx-pastix-<platform>.txt` with compilers from
`ccx-pastix-build-<platform>.txt` (both solved by `lock.ts`, URL and md5 per package). The prefix
it builds keeps a record in `share/loadpath-ccx/`: the platform, the sha256 of the locks, the
script and every patch in `scripts/patches`, the static libraries linked into ccx, their licence
texts, the source tarballs, and each conda package's `info/` folder (licence texts and recipe), so
packaging needs nothing outside the prefix. `packaging/src/ccx-build.ts` refuses a record that is
stale, incomplete or built for another platform before anything is installed, and gives every static library its own licence entry (CalculiX GPL-2.0-only, PaStiX
LGPL-3.0-or-later with the GPL-3.0 text it supplements, SPM CeCILL-2.0, SPOOLES public domain); a
static library with no entry fails the build. The shared libraries (Scotch CeCILL-C, hwloc,
OpenBLAS, ARPACK BSD-3-Clause, LLVM OpenMP Apache-2.0 with LLVM exception, libgfortran GPL-3.0
with the GCC runtime exception, libquadmath LGPL-2.1-or-later, zlib) are traced through the closure to their conda packages like
every other file. The build, bundling and verification of it were proven on macOS arm64 and Linux
x64 (below). Each installer carries the build's recipe (the script, both patches, both lock files)
with the CalculiX component in `tools/licenses/`, and `SOURCE-OFFER.txt` says how to rebuild ccx
with your own PaStiX and point Loadpath at it (`LOADPATH_CCX`), as the LGPL-3.0 requires.

## Environment per platform

FreeCAD creates the environment straight from package names on each CI run (`mamba create --copy
-c freecad/label/dev -c conda-forge python=3.11 freecad[*dev] calculix gmsh ...`), so two runs a
day apart can ship different builds. `--copy` makes real files instead of hard links into the
package cache, because the env becomes the app.

Ours: `packaging/env/environment.yml` names the five things we need (`python=3.12`,
`calculix=2.24`, `gmsh=4.15.2`, `python-gmsh=4.15.2`, `numpy`), and `node packaging/src/lock.ts`
solves it with `micromamba create --dry-run --json --platform <p>` (repodata only, no package
downloads) into `packaging/env/locks/<platform>.txt`: an explicit file, one
`<url>#<md5>` per line, where the URL carries the exact version and build string. Virtual packages
are pinned (`CONDA_OVERRIDE_OSX=11.0`, `CONDA_OVERRIDE_GLIBC=2.28`) so the solve does not depend
on the machine. `build.ts` installs the lock (`micromamba create --file <lock>`) into
`packaging/build/<platform>-env` and reuses it while the lock's sha256 is unchanged. We do not
need `--copy`: the stager copies files out anyway.

Pinning `python-gmsh` explicitly mattered: unpinned, the solver picked a build that dragged in
VTK, Qt 6, FFmpeg and OpenVINO (220 packages); pinned, 96 packages on osx-arm64.

Locks exist for osx-arm64, osx-64, linux-64 and win-64. A test checks every lock is well formed
and pins the tools' versions.

## Trimming

FreeCAD deletes by rule: `include/`, `*.a`, `__pycache__`, `conda-meta` (Linux), a few `share/`
folders, `*.h` and `*.cmake`, and rebuilds `bin/` from a hand list. Everything else stays,
whether anything loads it or not.

We trim by evidence instead (`packaging/src/closure.ts`): parse the load commands of `ccx`,
`gmsh`, `python`, `libgmsh` (which Python loads through ctypes, so no binary links it) and every
kept Python native module, resolve each reference the way dyld, ld.so or the Windows loader
would, and copy only what is reached. The binary reader (`binary.ts`) parses Mach-O (thin and
universal), ELF and PE in TypeScript, so the same code runs on every build host; it agrees with
`otool -l` on all 508 Mach-O files of the osx-arm64 env and with `objdump -p` on 531 ELF and 595
PE files (where they differ, ours also reports delay-loaded DLLs, which the loader needs too).

Python files are kept by rule (`layout.ts`): the stdlib minus tests, `tkinter`, `idlelib`,
`ensurepip`, `lib2to3`, `venv`, `sqlite3`, `curses`, `dbm`, `config-3.12-*` (holds
`libpython3.12.a`), and the native modules for Tk, ncurses, SQLite and OpenSSL (`_ssl`,
`_hashlib`; Python falls back to its built-in hashes); `site-packages` keeps only `numpy` and
`gmsh.py`; numpy loses `f2py`, its C headers, tests and stubs. Native libraries are then
stripped of local and debug symbols (`strip -x -S`, re-signed ad hoc) for another 14 MB.

What we cannot drop: gmsh links MED, MED links HDF5, every conda-forge HDF5 links libcurl, and
libcurl links libpsl (ICU, 36 MB), OpenSSL, Kerberos and libssh2. None of it runs, but dyld
refuses to start without it. A gmsh built without MED would remove about 50 MB.

### Sizes (osx-arm64)

| Stage                                                              | Size     |
| ------------------------------------------------------------------ | -------- |
| Dev `.tools/env` (unpinned spec)                                   | 2.1 GB   |
| Locked env as installed                                            | 501.8 MB |
| Locked env, FreeCAD-Bundle's trim                                  | 360.6 MB |
| Closure + Python rules                                             | 238.2 MB |
| + one OpenBLAS instead of three                                    | 211.6 MB |
| + stripped symbols (shipped)                                       | 197.6 MB |
| + precompiled bytecode (`--pyc`, not shipped)                      | +15 MB   |
| With the PaStiX ccx (not shipped; same-day SPOOLES build 201.2 MB) | 204.0 MB |
| Loadpath.app (Electron 263 MB + tools + web + asar)                | 494 MB   |
| DMG (ULFO)                                                         | 197 MB   |

Bytecode: precompiled `.pyc` saves about 0.3 to 1.3 s per Python start on a loaded machine but
costs 15 MB. The mesher sets `PYTHONDONTWRITEBYTECODE`, so without it Python never writes into
the signed app either way; `--pyc` is available if startup ever matters more than size.

## rpaths and install names

FreeCAD's `fix_macos_lib_paths.py` exists because codesign rejects some conda dylibs: it deletes
an LC_RPATH that is an absolute path to the file's own folder, rewrites an absolute
LC_REEXPORT_DYLIB to `@rpath/<name>`, and re-signs ad hoc after each edit (arm64 will not run an
unsigned or broken-signature binary).

`packaging/src/rpath.ts` plans the same fixes as data (`planFix`, unit tested) and applies them:
delete every absolute LC_RPATH, rewrite any absolute non-system load or install name to
`@rpath/`, add `@loader_path/<to lib>` when a file needs `@rpath` and has no relative rpath; for
ELF, `patchelf --set-rpath '$ORIGIN/...'`. Today conda-forge's builds need none of that (0 of 169
binaries); the 5 files we edit are the OpenBLAS name rewrites. The value is the check after it:
the bundle is re-read from disk and its closure resolved again with the bundle as the only
prefix. Any absolute path or unresolved library fails the build, so a regression in a conda
package stops CI instead of reaching a user.

## Python inside the bundle

FreeCAD's macOS launcher (`launcher/FreeCAD.cpp`) and Linux `AppRun` export `PREFIX`,
`PYTHONHOME`, `PYTHONPATH`, `LD_LIBRARY_PATH`, `SSL_CERT_FILE` and font paths before starting
FreeCAD, because FreeCAD embeds Python. Windows replaces `ssl.py` with a patched copy.

We need none of it: Python is a separate process (the mesher's helpers), conda's Python finds its
stdlib relative to `bin/python`, and `gmsh.py` finds `libgmsh` relative to itself
(`lib/libgmsh.4.15.dylib`, `Library/bin/gmsh.dll`). That is why the bundle keeps the conda
prefix layout instead of flattening it. The verifier runs everything with an empty environment to
hold us to that. We ship no SSL (agents never fetch from Python), so there is nothing to patch.

## macOS signing and notarisation

FreeCAD signs with `codesign --options runtime --timestamp --entitlements entitlements.plist`
every `*.dylib`, `*.so` and Mach-O executable, then the app last; its only entitlement is
`com.apple.security.cs.disable-library-validation`. It builds the DMG, runs `xcrun notarytool
submit --wait --keychain-profile`, then `xcrun stapler staple`.

electron-builder does the same walk (it signs every Mach-O in the app, including
`Contents/Resources/tools`) when `mac.hardenedRuntime` is on. `packaging/macos/entitlements.plist`
is used for the app and, through `entitlementsInherit`, for every nested binary: `allow-jit`
(V8), `allow-unsigned-executable-memory` (libffi under Python's ctypes) and
`disable-library-validation` (FreeCAD's key; Python dlopens numpy and libgmsh). Signing changes
Mach-O bytes, so the manifest's hashes are checked in electron-builder's `afterPack` hook, which
runs before signing (`packaging/electron/after-pack.mjs`, loaded through
`apps/desktop/build/after-pack.mjs` because electron-builder only loads hooks from the app folder).

Not done here: we have no Developer ID, so nothing was signed or notarised. To sign, provide
(the full list, and what unsigned users see, is in `packaging/MACOS.md`):

| Env var                                                    | What                                                                    |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `CSC_LINK`, `CSC_KEY_PASSWORD`                             | Developer ID Application certificate as a base64 .p12, and its password |
| `CSC_NAME`                                                 | Alternative on a Mac: the identity's name in the login keychain         |
| `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`    | Notarisation with an App Store Connect API key (recommended for CI)     |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Or notarisation with an Apple ID                                        |
| `APPLE_KEYCHAIN_PROFILE`                                   | Or a stored `notarytool` profile (local machines only)                  |
| `CSC_IDENTITY_AUTO_DISCOVERY=false`                        | Build unsigned (what we did)                                            |

Untested risk: whether ccx, gmsh and Python need fewer or more entitlements under the hardened
runtime than the ones above. The first signed build should run `verify.ts --skip-hashes --solve`
on the mounted DMG, as the workflow does.

## AppImage (untested)

FreeCAD builds an `AppDir` whose `usr/` is the conda env, an `AppRun` that sets `PYTHONHOME` and
fonts and can run any `usr/bin` tool by name, then `appimagetool --comp zstd` with
`-Xcompression-level 22`, an optional GPG signature and a zsync update URL.

We let electron-builder make the AppImage (and a deb); the tools go to `resources/tools` with
`$ORIGIN` rpaths, so no `AppRun` changes are needed. The linux-64 closure resolves fully (844
files, 325 MB before stripping, `liblapack`/`libblas`/`libcblas` collapsed into
`libopenblasp-r0.3.34.so`) and asks the system only for glibc (every library Ubuntu 22.04's libc6
installs, `libmvec` included: the PaStiX ccx's gfortran code calls it).

Before the licence block, the tools bundle with the PaStiX ccx ran in an Ubuntu 22.04 x64 container (emulated on an
arm64 Mac): `verify.ts` passes (1355 files, 74 licence components), the probe finds PaStiX,
SPOOLES and iterative scaling, `ccx -v` runs with an empty environment, and the cantilever case
solves with PaStiX to the macOS result (mean tip uz -0.190577 mm). It is 255.4 MB, 93.1 MB
gzipped, against 251.1 MB and 90.9 MB with conda's SPOOLES ccx. The AppImage and deb have not
been built or run. Still to decide: zstd compression and zsync updates.

## Windows (untested)

FreeCAD copies Python, its `DLLs` and `Lib` folders, every `Library\bin\*.dll` and the MinGW
runtime from `Library\mingw-w64\bin` into one flat `bin\`, because Windows only looks for a DLL's
dependencies next to the executable (and in system folders), and conda's activation, which adds
the other folders to PATH, never runs in an installed app. It then makes a 7z archive.

We keep the conda layout (so `gmsh.py` finds `Library/bin/gmsh.dll` and Python its `Lib/`) but
apply FreeCAD's fix where it matters: DLLs that resolve only from `Library/mingw-w64/bin` (for
example `libarpack.dll` for `ccx.exe`) are copied into `Library/bin`. The win-64 closure resolves
(1,709 files, 280.6 MB) and asks the system only for OS DLLs. Untested assumption: conda's Python
finds numpy's DLLs in `Library/bin` without activation.

## CI

FreeCAD's `freecad_bundle.yml` runs one job per OS on push (windows-latest, macos-latest,
macos-13, ubuntu-latest, ubuntu-22.04-arm), sets up Miniforge, installs appimagetool on Linux,
imports a GPG key, runs the platform script and uploads to a rolling GitHub release, deleting the
previous assets.

`.github/workflows/installers.yml` follows that matrix (macos-latest arm64, macos-15-intel x64,
ubuntu-22.04, windows-latest), on tags and manual dispatch. Each job installs micromamba, restores
the locked env from a cache keyed on its lock file, builds and verifies the tools bundle, builds
the app, packages with electron-builder (signed when the secrets exist), installs or mounts the
result and runs the verifier against it, then uploads installers, checksums and the manifest. It
is a sketch: none of it has run on GitHub.

## What was proven (osx-arm64, this Mac)

- The bundle built from the lock is byte-for-byte reproducible (two builds, 829 files, 0 differ).
- From the mounted DMG, with `env -i`: `ccx -v` (2.24), `gmsh --version` (4.15.2), and Python
  importing numpy 2.5.5 and gmsh, reading `examples/l-bracket.step` through OpenCASCADE and
  meshing it.
- `verify.ts --solve` on the mounted DMG: the CLI with only the bundled tools solves the
  l-bracket to safety factor 5.4138, the same as the dev setup (5.413824).
- The packaged app itself, started from the DMG with an empty environment, solved the same study
  through its agent port: safety factor 5.413823790410868, bit-identical to dev. This exercises
  the desktop's tool lookup (`apps/desktop/src/tools.ts`).
- The mesher, solver and server suites (24 files, 143 tests) pass with `LOADPATH_*` pointing
  into the bundle.
- The full verification suite (`bun run bench --convergence`, M16) with only the bundled tools:
  16 of 16 cases pass (2 pending on analysis types we lack), 4 of 4 CalculiX cross-checks, 12 of
  12 CalculiX test decks.
- Before the licence block, the PaStiX ccx from `.tools/ccx-pastix` bundled, passed the same
  checks, and `scripts/ccx-solver-probe.sh` found PASTIX, SPOOLES and ITERATIVE SCALING in the
  bundled copy. `build.ts` now refuses it (`PASTIX_LICENCE` in `solvers.ts`).

## Using it

```sh
node packaging/src/lock.ts                 # re-solve the locks after editing a spec in packaging/env
scripts/setup-tools.sh --with-pastix       # macOS and Linux: the faster PaStiX ccx, for this machine only
node packaging/src/build.ts                # stage packaging/build/<os>-<arch>/tools for this machine
node packaging/src/build.ts --ccx <prefix>/bin/ccx   # bundle another conda-layout ccx
node packaging/src/verify.ts --solve       # clean-env runs + l-bracket solve
bun run --cwd apps/desktop dist   # web, main, notices, then this machine's installer
```

`tools/manifest.json` records the platform, the tools' paths and versions, the lock file and its
sha256, the ccx source, the system libraries the bundle expects, the sizes above, and the size
and sha256 of every file.

## Follow-ups

- Ask CalculiX's author (Guido Dhondt) whether CalculiX is GPL-2.0 "or later"; if so, set
  `PASTIX_LICENCE` to `cleared` and rebuild the installers with `scripts/build-ccx-pastix.sh`.
- Windows has no PaStiX build (see "Solver per platform"): building PaStiX and CalculiX with
  MinGW from conda-forge's m2w64 tool chain would be the step after that.
- Run the workflow once per OS; expect to extend `LINUX_SYSTEM_LIBS` and `WINDOWS_SYSTEM_DLLS`
  in `packaging/src/closure.ts`, which fail the build loudly when a library is unaccounted for.
- Ask conda-forge (or build) a gmsh without MED to drop HDF5, curl and ICU (about 50 MB).
- `LaunchConfig.toolBinDir` now means `bin/` of a tools prefix; once `apps/desktop/src/main.ts`
  is free, rename it to `toolPrefix` so the name says what it is.
