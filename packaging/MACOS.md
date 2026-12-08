# The macOS installer

How the Loadpath DMG is built, what its window looks like and why, and what it takes to sign and
notarise it. Signing and notarisation background: [docs/exemplars/freecad-bundle.md](../docs/exemplars/freecad-bundle.md).
How t3code does the same: [docs/exemplars/t3code-release.md](../docs/exemplars/t3code-release.md).

## Build it

```sh
node packaging/src/build.ts                      # stage and verify the tools (minutes; once per lock change)
cd apps/desktop && bun run dist --arm64          # unsigned: dev, promote and review builds
cd apps/desktop && bun run dist:release --arm64  # signed with your Developer ID, notarised (see "Signing")
```

Both run apps/desktop/scripts/dist.ts: the web build, main, the notices, then electron-builder
for `--mac dmg zip` on this machine's arch. Output in `apps/desktop/dist/`:

| File                           | What                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `Loadpath-<version>-arm64.dmg` | The installer people download                                                             |
| `Loadpath-<version>-arm64.zip` | The same app zipped: what electron-updater installs from, if Loadpath updates             |
| `*.blockmap`                   | Differential-download maps for the updater (the zip's; the DMG's only when not notarised) |

`bun run dist:release` also writes `latest-mac.yml` (the version, the zip's name, size and sha512),
which the installed app reads to find an update, and puts the feed into the app as
`Contents/Resources/app-update.yml`. `bun run dist` writes neither: an unsigned build never updates.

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
`latest-mac.yml`, `Loadpath-<version>-arm64.zip`, its `.blockmap`, and the DMG (with its
`.blockmap` when the release was not notarised). Publish it as a full release (a draft or prerelease is not offered to stable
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
- CI is different on purpose: `.github/workflows/installers.yml` passes a certificate file as
  `CSC_LINK` and `CSC_KEY_PASSWORD`, which dist.ts leaves alone.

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
