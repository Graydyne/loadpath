# The macOS installer

How the Loadpath DMG is built, what its window looks like and why, and what it takes to sign and
notarise it. Signing and notarisation background: [docs/exemplars/freecad-bundle.md](../docs/exemplars/freecad-bundle.md).
How t3code does the same: [docs/exemplars/t3code-release.md](../docs/exemplars/t3code-release.md).

## Build it

```sh
node packaging/src/build.ts --platform osx-arm64 # stage and verify the tools (minutes; once per lock change)
cd apps/desktop && bun run dist --arm64          # unsigned: dev, promote and review builds
cd apps/desktop && bun run dist:release --arm64  # signed with your Developer ID, notarised (see "Signing")
```

Both run apps/desktop/scripts/dist.ts: the web build, main, the notices, then electron-builder
for `--mac dmg zip` on the arch named (`--arm64` or `--x64`; this machine's when neither). Use
`--platform osx-64` and `--x64` for the Intel build ("Intel Macs" below). Output in `apps/desktop/dist/`:

| File                           | What                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `Loadpath-<version>-arm64.dmg` | The installer people download (`-x64` for Intel Macs)                                     |
| `Loadpath-<version>-arm64.zip` | The same app zipped: what electron-updater installs from, if Loadpath updates             |
| `*.blockmap`                   | Differential-download maps for the updater (the zip's; the DMG's only when not notarised) |

`bun run dist:release` also writes `latest-mac.yml` (the version, the zip's name, size and sha512),
which the installed app reads to find an update, and puts the feed into the app as
`Contents/Resources/app-update.yml`. `bun run dist` writes neither: an unsigned build never updates.
Each arch's build keeps its feed as `latest-mac-arm64.yml` or `latest-mac-x64.yml`; once both
arches of one version are built into the same folder, `latest-mac.yml` names both
(`packaging/src/merge-update-yml.ts`), else it is the one arch's.

## Updates

The app updates itself from the GitHub releases of Graydyne/loadpath (the feed is chosen per
build in `packaging/src/update-feed.ts`; the app's side is `apps/desktop/src/updates/`). It reads
`latest-mac.yml` from the latest release (not a prerelease, unless the running version is one),
downloads the zip in the background (only the changed blocks, from the blockmaps, once it has a
previous download), and Squirrel.Mac installs it at the next quit or Restart. Squirrel.Mac
refuses an update not signed by the running app's Developer ID.

Nothing publishes: dist.ts always passes `--publish never` and refuses any other `--publish`. To
ship a release, build with `bun run dist:release`, then create a GitHub release whose tag is
`v<version>` (the `version` in apps/desktop/package.json) and attach, from `apps/desktop/dist/`:
`latest-mac.yml`, and for each arch `Loadpath-<version>-<arch>.zip`, its `.blockmap`, and the DMG
(with its `.blockmap` when the release was not notarised), and from `packaging/out/installers/`
`Loadpath-<arch>.dmg` and `SHA256SUMS` (release.ts and release-all.ts copy each DMG to that
fixed name, which README's download button links to, then write `SHA256SUMS` over every
installer and feed there; `shasum -a 256 -c SHA256SUMS` checks a download). With both arches, check that
`latest-mac.yml` names both zips before uploading: an Intel Mac finds no update in an arm64-only
feed. Arches built apart (two machines, two workflow jobs) merge with
`node packaging/src/merge-update-yml.ts <one latest-mac.yml> <the other> -o latest-mac.yml`.
Publish it as a full release (a draft or prerelease is not offered to stable
installs). Uploading by hand is enough; `electron-builder --publish always` with a `GH_TOKEN` would
do the same.

### Trying an update without GitHub

`packaging/src/update-test.ts` updates one commit's app to another's from a server on this Mac:

```sh
sh scripts/heavy.sh node packaging/src/update-test.ts build --dir <folder> --from v0.1.17 --to <commit>
node packaging/src/update-test.ts run --dir <folder>
```

`build` makes both signed apps (not notarised) in `<folder>`, on a port it checked is free. `run`
does the rest by itself, with nothing on your screen: it opens the older app, opens two studies and
an empty tab, moves and resizes the window, presses Install and Restart, then opens the newer app with
the same folders and checks that it is the new version, lets an agent in, and shows the same tabs in a
window of the same size and place. `--from` must be v0.1.17 or later: older versions did not keep the
window's place. It exits 0 when all of that
held, and always stops every process it started and deletes the test app's folders in `~/Library`
and its launchd job (`dev.loadpath.update-test.ShipIt`); then delete `<folder>`.

The test app has its own name and id (`LoadpathUpdateTest`, `dev.loadpath.update-test`), so it runs
beside an installed Loadpath, and folders of its own. Each app is a hidden test copy on a port of its
own (docs/ARCHITECTURE.md, "Test copies"). Versions from before 0.1.16 do not know `--test-copy`, and
Squirrel.Mac opens the new version without arguments, so `build` also writes another port in place
of 7878 and the same hiding (`apps/desktop/src/test-copy.ts`) into every version: the only changes
to a version's code. Squirrel.Mac opens the new version with your real `HOME`;
the script stops that copy before it reads anything (the comment at its top says how).

The build uses `--update-server=http://127.0.0.1:<port>/`, which `dist.ts` refuses on an unsigned
build or for any other host.

## The window

Opening the DMG shows a 640x400 Finder window: the app's graphite, the line "Drag Loadpath to
Applications", and a light drawing sheet with a faint 20pt grid on which the Loadpath icon and the
Applications folder stand, joined by one thin arrow; the mark sits in the sheet's corner where a
drawing keeps its title block. The volume is called "Loadpath" and uses the app icon.

- Layout, drawing and the check: `packaging/src/dmg.ts`. Regenerate the artwork with
  `node packaging/brand/dmg-background.ts` (needs `rsvg-convert`); it writes
  `packaging/brand/dmg-background.svg` and `apps/desktop/build/background.png` and `@2x.png`,
  which electron-builder joins into one HiDPI TIFF.
- `packaging/test/dmg.test.ts` fails when the config's icon positions leave the artwork, a
  background is missing or the wrong size, or the committed SVG is stale.
- Why a light sheet: Finder draws icon names in black on any background picture, in dark mode
  too, so names on graphite would vanish.
- Why everything sits in the top 316 points: Finder counts the title bar in the window size, and
  the user's path bar and status bar (global Finder settings) take more from the bottom.

## Signing

Signing is a choice made per build, never something electron-builder finds on its own
(`packaging/src/signing.ts`, held by `packaging/test/signing.test.ts`):

- **`bun run dist` is unsigned**, on every Mac. dist.ts always sets
  `CSC_IDENTITY_AUTO_DISCOVERY=false` and drops any `CSC_NAME` from the shell, so it never touches
  the keychain and never prompts for the signing key. The Electron binaries keep the ad-hoc
  signatures they ship with and `packaging/src/rpath.ts` re-signs the tools it edits ad hoc,
  which is what Apple silicon needs to run them. Dev and promote builds use this.
- **`bun run dist:release` signs with one named Developer ID Application identity.** Give its name
  (as Keychain Access shows it, with or without the "Developer ID Application:" prefix) in one of:
  - `LOADPATH_MAC_IDENTITY="Your Name (TEAMID)"` in the environment, or
  - `apps/desktop/signing.local.json`: `{ "identity": "Your Name (TEAMID)" }`. The file is in
    `.gitignore`; never commit it.

  dist.ts passes it to electron-builder as `CSC_NAME` (auto-discovery still off), also signs the
  DMG, and replaces the name, team ID and certificate hashes with placeholders in the build
  output. The first signing asks macOS for access to the key: that prompt is yours to answer
  ("Always Allow" stops it coming back for `codesign`).

- A release then checks itself: `codesign --verify --deep --strict` on the app, and
  `node packaging/src/signatures.ts <app>`, which fails unless every Mach-O file in the app
  (Electron's frameworks and helpers, and every ccx, gmsh, Python and dylib under
  `Contents/Resources/tools`) carries the app's team signature with the hardened runtime.
  `codesign --deep` alone does not show that: a binary under `Resources` is sealed by its hash,
  never checked as code.
- Everything is signed with the hardened runtime and `packaging/macos/entitlements.plist`
  (`entitlementsInherit` uses the same file for every nested binary): `allow-jit` for V8,
  `allow-unsigned-executable-memory` for libffi under Python's ctypes, and
  `disable-library-validation` so Python can load numpy and libgmsh, which carry no Apple
  signature of their own.
- The `loadpath` command (`Contents/Resources/cli`: a shell launcher, the bundled CLI and its
  playbook; `src/cli-launcher.ts`) is no code of its own: the launcher runs the bundled CLI with
  the app's signed executable under `ELECTRON_RUN_AS_NODE`, so the `runAsNode` fuse must stay on
  (it is Electron's default; `test/cli-launcher.test.ts` fails if `electronFuses` turns it off).
  As files under `Resources`, all three are sealed by the app's signature: editing one breaks
  `codesign --verify`.
- The hand-started workflow (`.github/workflows/installers.yml`, `sign: true`) runs the same
  `dist:release`: it passes the certificate file as `CSC_LINK` and `CSC_KEY_PASSWORD`, which
  dist.ts leaves alone, and the identity's name as `LOADPATH_MAC_IDENTITY`.

The first signed build (0.1.0, 2026-12-07) passed all of this: 197 Mach-O files signed by the
app's team with the hardened runtime, no keychain prompt, the DMG signed too. From the mounted
DMG, `verify.ts --solve` ran ccx, gmsh and Python with numpy and gmsh, and the app opened its
window in its `LOADPATH_SCREENSHOT` smoke mode. The first notarised build (0.1.0, the same day)
was accepted by Apple for both the app and the DMG with nothing flagged; `spctl` says `accepted,
source=Notarized Developer ID` for both, and the app in the update zip is stapled too.

## Notarisation

`bun run dist:release` notarises when the release names an App Store Connect API key next to the
identity, in the environment or in the same untracked file:

```json
{
  "identity": "Your Name (TEAMID)",
  "notarize": {
    "apiKeyPath": "/Users/you/.private_keys/AuthKey_<KEYID>.p8",
    "apiKeyId": "<KEYID>",
    "apiIssuer": "<issuer UUID>"
  }
}
```

or `LOADPATH_NOTARY_KEY` (the `.p8` path), `LOADPATH_NOTARY_KEY_ID` and `LOADPATH_NOTARY_ISSUER`,
which take the place of the file's block when any of them is set. Keep the file at mode 600. The
key is made in App Store Connect → Users and Access → Integrations → Team Keys (Developer role)
and downloads once. A release without a `notarize` block is signed but not notarised.

Run a release:

```sh
node packaging/src/build.ts                    # if the tools lock changed
bun run --cwd apps/desktop dist:release   # Apple's queue makes this take several minutes
```

What happens (`packaging/src/signing.ts`, `apps/desktop/scripts/dist.ts`):

- The key is checked before anything builds: all three values, an absolute path to a file that
  exists, a 10-character Key ID, a UUID issuer.
- dist.ts hands electron-builder `APPLE_API_KEY` (the `.p8` path: electron-builder 26.18 passes
  it to `@electron/notarize`, which hands it to `notarytool --key`; its docs' "base64 contents"
  is wrong for this version), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. electron-builder
  notarises and staples the app before it makes the DMG and zip, so the update zip carries the
  stapled app.
- electron-builder does not notarise the DMG, so dist.ts submits it with `xcrun notarytool submit
--wait` and the same key, staples it, and fails unless Apple says `Accepted` (the error names
  the submission, for `xcrun notarytool log <id>`). Stapling changes the DMG's bytes, so a
  notarised release writes no DMG blockmap and leaves the DMG out of `latest-mac.yml`; the
  updater only downloads the zip.
- It then checks `xcrun stapler validate` and `spctl -a -vv` on the app, and `spctl -a -vv -t
install` on the DMG: both must say `source=Notarized Developer ID`.
- The key's path, ID and issuer are taken out of the build log, like the identity.
- **`bun run dist` never notarises**: dist.ts drops every `APPLE_*` variable from the shell before
  electron-builder runs, since electron-builder notarises whenever it finds them.

The entitlements need nothing more for notarisation: Electron's hardened runtime wants `allow-jit`
(and on some versions `allow-unsigned-executable-memory`), which the file already has.

Afterwards, run
`node packaging/src/verify.ts --skip-hashes --solve --tools <mount>/Loadpath.app/Contents/Resources/tools`
against the mounted DMG.

Updates need no notarisation of their own: Squirrel.Mac checks only the code signature, and an
update it downloads carries no quarantine flag, so Gatekeeper never looks at it. Notarisation
matters for the first install from the DMG.

## What people see without notarisation

The DMG opens and the drag works. Opening the app the first time is blocked, because the download
is quarantined and the app is not notarised (signed or not):

- **macOS 15 and later**: "“Loadpath” Not Opened. Apple could not verify “Loadpath” is free of
  malware…", with Done and Move to Trash. Click Done, open **System Settings → Privacy &
  Security**, scroll to Security, click **Open Anyway** next to "“Loadpath” was blocked to protect
  your Mac", enter the password, then **Open Anyway** again. Control-click → Open no longer skips
  this.
- **macOS 14 and earlier**: Control-click (right-click) Loadpath in Applications, choose **Open**,
  then **Open** in the dialog.
- Either way, for people comfortable in Terminal:
  `xattr -dr com.apple.quarantine /Applications/Loadpath.app`.

## Intel Macs

The Intel (x64) build is one more build of the same kind, made on the Apple-silicon Mac:

```sh
node packaging/src/build.ts --platform osx-64    # micromamba fetches the x86-64 conda packages
cd apps/desktop && bun run dist --x64            # or dist:release --x64
node packaging/src/verify-arch.ts --platform osx-64 dist/mac/Loadpath.app
```

or `node packaging/src/release.ts --platform osx-64 --verify` (apps/desktop/README.md), which
does all three and runs the app's tools and window from the DMG. electron-builder puts the x64
app in `dist/mac/` (x64 is its default arch, so no suffix), the arm64 one in `dist/mac-arm64/`.

- **Solver.** The Intel build ships conda-forge's ccx (SPOOLES and the iterative solvers), not
  PaStiX: `scripts/build-ccx-pastix.sh` builds on its own platform, and this Mac cannot run
  x86_64 code (no Rosetta). The licences and source offer are conda's, as on Windows. To ship
  PaStiX on Intel, run the script on an Intel Mac, under Rosetta
  (`arch -x86_64 bash scripts/build-ccx-pastix.sh --prefix .tools/ccx-pastix-osx-64`, then
  `node packaging/src/build.ts --platform osx-64 --ccx .tools/ccx-pastix-osx-64/bin/ccx`; the
  default prefix holds this Mac's arm64 build) or on the `macos-15-intel` runner, and delete the
  osx-64 line of `PASTIX_NOT_BUILT` in `packaging/src/solvers.ts`.
- **Arch check.** The afterPack hook fails any macOS build holding a Mach-O that is not its arch
  alone (`packaging/src/verify-arch.ts`): an arm64 slice in the Intel app, or a binary with no
  x86_64 slice, would not show under Rosetta. 0.1.0: 183 Mach-O files, all x86_64.
- **Minimum macOS 13.0** on both arches: Electron 45's own `LSMinimumSystemVersion` in the built
  app (the tools need only 11.0, `MACOS_MINIMUM` in `packaging/src/platform.ts`). Intel Macs from
  about 2017 on run macOS 13.
- **Size.** 0.1.0 unsigned: DMG 219.6 MB, zip 213.0 MB (the arm64 DMG is 201.1 MB; the x64
  tools are 273 MB unpacked against arm64's 201 MB).
- **Rosetta.** The x64 tools and app run on Apple silicon only with Rosetta 2
  (`softwareupdate --install-rosetta`); release.ts says "not verified" without it. Rosetta hides
  faults a real Intel Mac shows (an instruction the CPU lacks in a conda package), so each
  release still wants one run on a real Intel Mac: open the DMG, run the L-bracket, compare the
  verdict and peak with the arm64 build.
- **Updates.** electron-updater picks the zip by name: on an Apple-silicon Mac (an x64 app under
  Rosetta included) the files with `arm64` in their names, else the others. An Intel app under
  Rosetta therefore updates to the arm64 build. `apps/desktop/test/update-feed-arch.test.ts`
  holds the merged feed to that with the shipped electron-updater.

## Universal

Not worth it. electron-builder's universal merge (`@electron/universal`) needs every Mach-O pair
`lipo`-able and every other file identical between the two apps; two conda environments differ in
file sets and contents, so it would mean shipping both tool trees side by side and picking one at
run time: a ~400 MB download that everyone pays for.
