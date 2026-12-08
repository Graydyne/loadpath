# t3code: how it builds and ships its macOS DMG

Study of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) (MIT, © 2026 T3 Tools Inc.), read
at commit `7c6d783` (2026-12-07), for Loadpath's own DMG. No code was copied: Loadpath's version is
config plus a small layout module, written from electron-builder's docs. Files read:
`scripts/build-desktop-artifact.ts`, `apps/desktop/resources/dmg/dmg-background-*.svg`,
`scripts/merge-release-update-manifests.ts`, `scripts/sign-macos.ts`,
`.github/workflows/release.yml`, `.github/workflows/release-desktop.yml`,
`apps/marketing/src/lib/releases.ts`, `apps/marketing/src/pages/[...locale]/download.astro`.

## What t3code does

| Area             | t3code                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build config     | Generated in code (`build-desktop-artifact.ts` writes the electron-builder config into a staging folder per build), not a static `package.json` block                                                                                                                                                   |
| Targets          | `mac.target: ["dmg", "zip"]`: the DMG for people, the zip for electron-updater (Squirrel.Mac updates from a zip, never from a DMG)                                                                                                                                                                      |
| Architectures    | Two CI jobs, `desktop_mac_arm64` and `desktop_mac_x64`, one DMG each. The script also accepts `universal` but releases do not use it. For a single-arch build it excludes the other arch's native prebuilds, since macOS 27 warns that an arm64 app holding x64-only code will not open on macOS 28     |
| Artifact names   | `artifactName: "T3-Code-${version}-${arch}.${ext}"`, so `T3-Code-0.1.14-arm64.dmg`, `-x64.dmg`, `-arm64.zip`. The Linux AppImage drops the version (`T3-Code-${arch}.AppImage`) because electron-updater only replaces an AppImage in place when its name has no version                                |
| Update metadata  | electron-builder writes `latest-mac.yml` per arch; `merge-release-update-manifests.ts` merges the arm64 and x64 files into one `latest-mac.yml` (refuses when either is missing) before upload. Publish config is `provider: github`, `releaseType: release` (nightly: `prerelease`, channel `nightly`) |
| DMG background   | An SVG per channel (`dmg-background-latest.svg`, `-nightly.svg`) rasterised by `sips` at build time to `@1x` 640x432 and `@2x` 1280x864 PNGs; electron-builder joins them into a HiDPI TIFF. Light grey artwork, the T3 mark top-left, one heading, a curved arrow, one line of grey small text below   |
| DMG layout       | `window` 640x432 ("DMG bounds include Finder's 32px title bar; keep that artwork strip clear"), `iconSize: 120`, `iconTextSize: 12`, app at (166, 214), Applications at (474, 214)                                                                                                                      |
| Volume name      | `"<Product> <version> Installer"`, because Finder caches a DMG's background by volume name, so each installer gets its own                                                                                                                                                                              |
| Signing          | `mac.sign` points at a tiny wrapper around `@electron/osx-sign` (batched codesign calls). Secrets: `CSC_LINK`, `CSC_KEY_PASSWORD`; notarisation with `APPLE_API_KEY` (written to a `.p8` file first), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`                                                            |
| Launch check     | CI mounts the DMG (`hdiutil attach -nobrowse -readonly -mountpoint`), runs the app's executable from the mount with a smoke script, detaches                                                                                                                                                            |
| Website download | Cards carry `data-asset="arm64.dmg"` / `"x64.dmg"`; script fetches `api.github.com/repos/<repo>/releases/latest` (nightly: the release list), caches it in `sessionStorage`, and sets each card's `href` to the asset whose name ends in `-<data-asset>`. Without JS the link is the releases page      |

## What Loadpath takes

- **DMG plus zip on macOS, named `Loadpath-<version>-<arch>.<ext>`** (`mac.artifactName` in
  `apps/desktop/package.json`; `builderArgs` in `packaging/src/platform.ts` asks for both). The
  zip costs one more ~200 MB artifact per build; it is what electron-updater needs if Loadpath ever
  auto-updates, and it is not published anywhere yet.
- **Artwork from a checked-in SVG, rendered at 1x and 2x.** Loadpath goes further: the SVG is
  generated from the same layout constants the builder config is tested against
  (`packaging/src/dmg.ts`), the PNGs are committed (`packaging/brand/dmg-background.ts`), and the
  text is set in the app's Inter through a private fontconfig, so a rebuild does not depend on the
  machine's fonts.
- **Mount the built DMG and run from it** (`packaging/src/release.ts --verify`, which runs
  `verify.ts --solve` against the mounted app and opens its window in smoke mode).
- **Arch per build, not universal** (see "Intel Macs" and "Universal" in `packaging/MACOS.md`).
- **One `latest-mac.yml` for both arches**, merged from the two builds' feeds
  (`packaging/src/merge-update-yml.ts`, written from electron-builder's own two-arch output).

## What Loadpath does not take

- **A generated builder config.** t3code needs it for channels, passkey entitlements and Windows
  sidecars. Loadpath has one channel and its config is static, so it stays in `package.json`
  where `packaging/test/dmg.test.ts` can read it.
- **`dmg.window`.** electron-builder 26.18's `dmgUtil.js` sizes the window from the background
  image whenever a background is set and drops `dmg.window`; t3code's 640x432 only matches because
  its image is 640x432. Loadpath's test refuses `dmg.window` so nobody tunes a number that does
  nothing.
- **Versioned volume names.** The user asked for "Loadpath". The cost: Finder may show a cached
  background when someone mounts a new Loadpath DMG after an old one with different artwork. The
  artwork changes rarely; if it does, change `dmg.title` for that release.
- **Light-on-light grey artwork and grey small text.** Loadpath's window is the app's graphite (see
  below), with one line of text and no subtext.
- **A custom `mac.sign` hook.** electron-builder's own signing walks `Contents/Resources/tools`
  already (freecad-bundle.md); batching is an optimisation to revisit only if signing is slow.

## Found while building Loadpath's window

- Finder draws icon names in **black on any background picture, in dark mode too**. Setting the
  `.DS_Store` background colour to graphite under the picture did not change it (tried on a probe
  volume with a fresh name). So a dark window cannot have its icons on the dark: Loadpath's
  artwork puts them on a light drawing sheet inside the graphite.
- Finder's window size **includes the title bar**, and the user's global path bar and status bar
  (which a DMG's `.DS_Store` cannot turn off) take about 56 more points from the bottom. Everything
  that matters sits in the top `height - 84` points (`DMG_WINDOW.safeHeight`).

## The download button, as it could work for Loadpath (proposal, nothing built)

Two ways, both with GitHub releases:

1. **Stable asset name, no script.** Upload each release's DMG a second time under a name without
   the version, `Loadpath-arm64.dmg` (and later `Loadpath-x64.dmg`). The button is then a plain
   link: `https://github.com/<owner>/loadpath/releases/latest/download/Loadpath-arm64.dmg`. GitHub
   redirects it to the newest non-prerelease release. It works without JavaScript and needs no API
   quota; the cost is one extra upload per asset. electron-builder can make the copy itself with a
   second `artifactName`, or the release step copies the file.
2. **t3code's way.** Keep only versioned names, fetch `releases/latest` from the GitHub API in the
   page, pick the asset ending in `-arm64.dmg`. Unauthenticated API calls are limited to 60 an hour
   per visitor IP, so it needs the releases-page fallback and the `sessionStorage` cache t3code
   has.

Option 1 is simpler and is what Loadpath should propose. Either way the site picks the arch: Apple
silicon by default, with an "Intel Mac" link once an x64 DMG exists.

## Updates

How t3code's desktop app updates itself, read at the same commit (`apps/desktop/src/updates/`,
`apps/desktop/src/electron/ElectronUpdater.ts`, `apps/web/src/components/desktopUpdate.*`,
`apps/web/src/components/sidebar/SidebarUpdatePill.tsx`). Ideas only: Loadpath's updater
(`apps/desktop/src/updates/`) was written from electron-updater's and Electron's docs, so nothing
needs crediting in ATTRIBUTION.md.

| Area                | t3code                                                                                                                                                                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| When it checks      | 15 s after start, then hourly, and 15 s after the Mac wakes. A failed check retries once after 2 minutes. It checks again right before a download and before an install, since the last answer can be hours old. Nothing on window focus                                                     |
| Download            | `autoDownload` off: a check only offers; the download starts when the person clicks the sidebar button (or the server's "update everything" flow asks). Differential download on, except an Intel build on Apple silicon, which takes the full arm64 zip to move arch. Progress in 10% steps |
| Telling the person  | A round icon button in the sidebar, with a tooltip ("Update 0.2.0 ready to download", "Downloading update (40%)", "Update 0.2.0 downloaded. Click to restart and install.") and a hover card of release notes. Toasts for errors and after a manual download. No banner, no snooze           |
| Restart or quit     | Restart only: `autoInstallOnAppQuit` is off, and a click asks "Install update X and restart T3 Code? Any running tasks will be interrupted." Before quitting it writes markers, stops its backends and closes tunnels; a failed install restarts them                                        |
| Channels            | `latest` and `nightly`, defaulted from the version string, with an "Update track" setting. Nightly turns on `allowPrerelease`; a guarded track switch allows a downgrade for one check                                                                                                       |
| Release notes       | From electron-updater's `releaseNotes` (all intermediate ones on nightly), stripped of HTML and capped, in the sidebar hover card, with a link to the GitHub release                                                                                                                         |
| Failure, rollback   | Errors are typed (check, download, install) and logged with URLs and tokens redacted. A deleted download is fetched again. On the next launch, still being the old version marks the update "did not apply. Click to retry." No rollback; a bad signature is just an error                   |
| Off                 | Unpackaged builds, no `app-update.yml`, an environment switch, or an unsupported Linux package: each says why in the settings row                                                                                                                                                            |
| State to the window | A union (`disabled`, `idle`, `checking`, `up-to-date`, `available`, `downloading`, `downloaded`, `error`) of pure reducers, pushed to every window on change and pulled once at start                                                                                                        |
| Packaging           | electron-updater 6.8.9 bundled by Vite into main; GitHub provider, `releaseType` `release` (nightly: `prerelease`)                                                                                                                                                                           |

### What Loadpath takes

- **A union of states with pure reducers, pushed to the window and read once at start.**
  Loadpath's is `UpdatePhase` in `@loadpath/contracts` (also what agents read with `app.update`)
  and `stepUpdate` in `apps/desktop/src/updates/machine.ts`.
- **Check a little after start-up, then on an interval**: 10 s, then every 4 hours (an FEA app
  is left open for days, and nothing here is urgent enough for hourly).
- **Say why updates are off, without an error**: run from source, not a signed release (no
  `app-update.yml`), or not macOS.
- **Differential downloads** through the blockmaps electron-builder writes.
- **A stable channel by default, decided by the version string**: a `0.3.0-beta.1` build
  follows prereleases (electron-updater's own `allowPrerelease` default). No setting yet.

### What Loadpath does differently

- **Downloads by itself and installs at the next quit** (`autoDownload` and
  `autoInstallOnAppQuit` on). A person never has to act for an update to land; Restart only makes
  it sooner. t3code asks first because its updates interrupt running coding agents.
- **Ready means Squirrel.Mac accepted it.** electron-updater says "downloaded" before Squirrel.Mac
  has checked the code signature; Loadpath waits for Squirrel's own `update-downloaded`, so a
  wrongly signed update never shows "Restart", and the refusal is logged in plain words.
- **One quiet line**, only when an update is ready: "Update ready: Loadpath 0.2.0. Restart to
  update." with Later and Restart, at the corner where the restore question appears. Checking,
  downloading and failures say nothing.
- **Restart goes through the quit path.** A run or sweep in any tab refuses it; unsaved tabs are
  asked about one by one, as quitting asks; then the new version reopens the same tabs.
- **Agents can read the update and ask for a restart, never restart.** The line then names the
  agent; the person chooses when.
- **No release-notes popover yet.** The line names the version; notes belong on the GitHub release.
