# The macOS installer

How the Loadpath DMG is built, what its window looks like and why, and what it takes to sign and
notarise it. Signing and notarisation background: [docs/exemplars/freecad-bundle.md](../docs/exemplars/freecad-bundle.md).
How t3code does the same: [docs/exemplars/t3code-release.md](../docs/exemplars/t3code-release.md).

## Build it

```sh
node packaging/src/build.ts                      # stage and verify the tools (minutes; once per lock change)
cd apps/desktop && pnpm dist --arm64             # unsigned: dev, promote and review builds
cd apps/desktop && pnpm dist:release --arm64     # signed with your Developer ID (see "Signing")
```

Both run apps/desktop/scripts/dist.ts: the web build, main, the notices, then electron-builder
for `--mac dmg zip` on this machine's arch. Output in `apps/desktop/dist/`:

| File                           | What                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `Loadpath-<version>-arm64.dmg` | The installer people download                                                 |
| `Loadpath-<version>-arm64.zip` | The same app zipped: what electron-updater installs from, if Loadpath updates |
| `*.blockmap`                   | Differential-download maps for the updater                                    |

`pnpm dist:release` also writes `latest-mac.yml` (the version, the zip's name, size and sha512),
which the installed app reads to find an update, and puts the feed into the app as
`Contents/Resources/app-update.yml`. `pnpm dist` writes neither: an unsigned build never updates.

## Updates

The app updates itself from the GitHub releases of Graydyne/loadpath (the feed is chosen per
build in `packaging/src/update-feed.ts`; the app's side is `apps/desktop/src/updates/`). It reads
`latest-mac.yml` from the latest release (not a prerelease, unless the running version is one),
downloads the zip in the background (only the changed blocks, from the blockmaps, once it has a
previous download), and Squirrel.Mac installs it at the next quit or Restart. Squirrel.Mac
refuses an update not signed by the running app's Developer ID.

Nothing publishes: dist.ts always passes `--publish never` and refuses any other `--publish`. To
ship a release, build with `pnpm dist:release`, then create a GitHub release whose tag is
`v<version>` (the `version` in apps/desktop/package.json) and attach, from `apps/desktop/dist/`:
`latest-mac.yml`, `Loadpath-<version>-arm64.zip`, its `.blockmap`, and the DMG with its
`.blockmap`. Publish it as a full release (a draft or prerelease is not offered to stable
installs). Uploading by hand is enough; `electron-builder --publish always` with a `GH_TOKEN` would
do the same.

### Trying an update without GitHub

`--update-server=http://127.0.0.1:<port>/` points a signed build at a local server instead
(refused on an unsigned build or any other host). Build two versions into a folder of your own,
serve the newer one's `latest-mac.yml`, zip and blockmap, and run the older:

```sh
LOADPATH_MAC_IDENTITY="Your Name (TEAMID)" node apps/desktop/scripts/dist.ts --release \
  --update-server=http://127.0.0.1:<port>/ -c.directories.output=<folder>/v1 \
  -c.appId=dev.loadpath.update-test -c.productName=LoadpathUpdateTest \
  -c.extraMetadata.productName=LoadpathUpdateTest -c.extraMetadata.version=0.1.0
# the same with 0.1.1-test into <folder>/v2; serve <folder>/v2 on 127.0.0.1:<port>
LOADPATH_USER_DATA=<folder>/user LOADPATH_STUDY_DIR=<folder>/studies \
  <folder>/v1/mac-arm64/LoadpathUpdateTest.app/Contents/MacOS/LoadpathUpdateTest
```

Squirrel.Mac relaunches the new version without your environment, so that first relaunch uses
the default folders (`~/Library/Application Support/LoadpathUpdateTest`, `~/Documents/Loadpath`):
quit it and start it again with the same variables to see the tabs come back. A real install has
no such variables, so its relaunch reopens the tabs itself.

The other app id and name keep the test apart from an installed Loadpath (its Squirrel state is
`~/Library/Caches/dev.loadpath.update-test.ShipIt`); the download cache,
`~/Library/Caches/@loadpathdesktop-updater`, is the real app's too, so delete it afterwards.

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

- **`pnpm dist` is unsigned**, on every Mac. dist.ts always sets
  `CSC_IDENTITY_AUTO_DISCOVERY=false` and drops any `CSC_NAME` from the shell, so it never touches
  the keychain and never prompts for the signing key. The Electron binaries keep the ad-hoc
  signatures they ship with and `packaging/src/rpath.ts` re-signs the tools it edits ad hoc,
  which is what Apple silicon needs to run them. Dev and promote builds use this.
- **`pnpm dist:release` signs with one named Developer ID Application identity.** Give its name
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
- CI is different on purpose: `.github/workflows/installers.yml` passes a certificate file as
  `CSC_LINK` and `CSC_KEY_PASSWORD`, which dist.ts leaves alone.

The first signed build (0.1.0, 2026-12-07) passed all of this: 197 Mach-O files signed by the
app's team with the hardened runtime, no keychain prompt, the DMG signed too. From the mounted
DMG, `verify.ts --solve` ran ccx, gmsh and Python with numpy and gmsh, and the app opened its
window in its `LOADPATH_SCREENSHOT` smoke mode. `spctl` then says `rejected,
source=Unnotarized Developer ID` for both the DMG and the app: that is notarisation missing,
nothing else.

## Notarisation (not set up)

A signed but un-notarised app still meets Gatekeeper's block on other Macs ("Apple could not
verify…"), only now it names a known developer. Notarising needs credentials the release owner
creates; nothing here makes or looks for them. Set **one** of these before `pnpm dist:release`,
and electron-builder notarises the app and staples the ticket (it does so whenever they are
present, unless `mac.notarize` is `false`):

| What                                                                                  | Environment                                                                                                                              |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| An App Store Connect API key (recommended): the `.p8` file, its Key ID, the Issuer ID | `APPLE_API_KEY` (path to the `.p8`, as electron-builder 26.18 passes it to `@electron/notarize`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` |
| Or an Apple ID with an app-specific password (made at appleid.apple.com)              | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`                                                                               |
| Or a `xcrun notarytool store-credentials` profile on the build Mac                    | `APPLE_KEYCHAIN_PROFILE` (and `APPLE_KEYCHAIN` if not the default keychain)                                                              |

After a notarised build, `spctl -a -vv -t install Loadpath-<version>-arm64.dmg` should say
`accepted` with `source=Notarized Developer ID`. Then run
`node packaging/src/verify.ts --skip-hashes --solve --tools <mount>/Loadpath.app/Contents/Resources/tools`
against the mounted DMG.

Updates need no notarisation of their own: Squirrel.Mac checks only the code signature, and an
update it downloads carries no quarantine flag, so Gatekeeper never looks at it. Notarisation
matters for the first install from the DMG. Once it is set up, electron-builder notarises and
staples the app before it zips it, so the update zip carries the stapled app; nothing in the
updater changes.

## What people see before notarisation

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

## x64 and universal

The tools are conda builds per arch (`osx-arm64`, `osx-64`), about 195 MB each.

- **x64**: one more build of the same kind. Stage the Intel tools
  (`node packaging/src/build.ts --platform osx-64`), build with `--x64`, and verify on an Intel
  Mac or under Rosetta. Cost: another ~200 MB DMG and zip, one more verify run per release, and
  `latest-mac.yml` from the two arches merged (t3code does this).
- **Universal**: not worth it. electron-builder's universal merge (`@electron/universal`) needs
  every Mach-O pair `lipo`-able and every other file identical between the two apps; two conda
  environments differ in file sets and contents, so it would mean shipping both tool trees
  side by side and picking one at run time: a ~400 MB download that everyone pays for.
