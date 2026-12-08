# 41 · Intel Mac installer

Refines PRD O5 for osx-64 (`packaging/MACOS.md`: "one more build of the same kind"). Effort **S**.
Lane: installers.

## 1. Goal and user story

- **Hana** has a 2019 Intel MacBook Pro. She downloads the Intel DMG, opens Loadpath (signed and
  notarised like the Apple-silicon build), and runs the L-bracket.
- **An agent** on that Mac uses the same MCP server; nothing differs.

## 2. Legacy vs Loadpath route

Legacy tools often dropped Intel Macs or never had macOS at all. Loadpath ships both
architectures as separate downloads, because a universal build would carry two copies of every
bundled tool (about 400 MB more, `MACOS.md`).

## 3. Contracts

None. `packaging/src/solvers.ts` osx-64 row: conda-forge ccx (SPOOLES and iterative) until an
x86_64 PaStiX ccx is built (`PASTIX_NOT_BUILT`: `scripts/build-ccx-pastix.sh` builds on its own
platform, and the Apple-silicon build Mac has no Rosetta); `packaging/env/locks/osx-64.txt` and
the osx-64 PaStiX locks exist.

## 4. Study file changes

None.

## 5. Build (on demand)

On the Apple-silicon development Mac, per `MACOS.md`:

1. `node packaging/src/build.ts --platform osx-64` (stages the osx-64 conda env; micromamba
   fetches x86-64 packages on an arm64 host).
2. `bun run dist --x64` (unsigned) or `bun run dist:release --x64` (Developer ID signing and
   notarisation with the existing App Store Connect API key).
3. Merge the two `latest-mac.yml` update files (arm64 and x64) into one, as `MACOS.md` describes,
   so auto-update serves each architecture its own build. `packaging/src/merge-update-yml.ts`
   does this; dist.ts calls it when both arches are built into one folder, and its command line
   merges builds made apart.

Or on a hand-triggered `macos-15-intel` runner (42).

## 6. Solver deck

None.

## 7. Results, verdict and trust impact

None; 30's SPOOLES budget line applies. Intel Macs are slower: the timing run on one Intel Mac
is recorded, not gated.

## 8. UI

None.

## 9. Verification

- Under Rosetta on the Apple-silicon Mac: `arch -x86_64` launch of the x64 app with a scratch
  `LOADPATH_USER_DATA`; driven with agent-desktop (AGENTS.md: own instance, never `--headed`):
  import, run the L-bracket, compare verdict and peak with the arm64 reference (±1 %).
- Every Mach-O in the app, Electron's and the tools', is x86_64 only (no arm64 slices left by
  mistake, no missing x86_64 dylibs): `packaging/src/verify-arch.ts`, run by the afterPack hook
  on every macOS build (either arch).
- `spctl --assess` and `codesign --verify --deep --strict` pass for the signed build;
  `xcrun stapler validate` for the notarisation ticket.
- Once per release, on a real Intel Mac if one is available (Rosetta hides some faults such as
  AVX instructions in a dependency that the Intel CPU lacks: older Intel Macs lack AVX-512, and a
  conda package built for a newer baseline would crash).

## 10. Tests

- `packaging/test/merge-update-yml.test.ts`.
- `packaging/test/verify-arch.test.ts` on a fixture tree.

## 11. Files touched and owned

`packaging/src/merge-update-yml.ts`, `packaging/src/verify-arch.ts`, `packaging/MACOS.md`
(the steps above), `apps/desktop` build config (x64 artefact names).

## 12. Dependencies and effort

None. **S**.

## 13. Open questions

1. Oldest macOS to support on Intel: answered, macOS 13.0 (Electron 45's `LSMinimumSystemVersion`
   in the built app, both arches; DECISIONS takes Electron's minimum).
2. Is there an Intel Mac available for the once-per-release check?
