# Contributing to Loadpath

Thanks for helping. Loadpath values correct answers over impressive ones: every result it shows must be checked and honest about its limits. Contributions are held to the same bar.

## Be kind

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## Set up

```sh
scripts/setup-tools.sh   # CalculiX and Gmsh into .tools/ (needs micromamba)
bun install
bun run check            # format, lint, typecheck, tests
bun run bench            # verification benchmarks
```

`bun run bench` never downloads SimJEB. The SimJEB bracket step is separate and opt-in:
`bun run bench:simjeb --accept-simjeb-licence`. SimJEB's CAD files are licensed for non-commercial
use only, so accept that licence before you run it.

## Before you open a pull request

- **Format and checks:** `bun run check` passes, and `bun run bench` does too if you touched meshing, solving or results.
- **Tests with changes:** every behaviour change comes with a test that would catch a regression. Every bug fix starts with a failing test.
- **UI states:** if you changed the UI, each state is in the gallery (`/states`), and `bun run --cwd apps/web test:states` passes.
- **Project rules:**
  - [docs/DESIGN.md](docs/DESIGN.md) for interface and copy;
  - [docs/EFFECT.md](docs/EFFECT.md) for Effect v4 patterns;
  - [docs/CLEAN-ROOM.md](docs/CLEAN-ROOM.md): no vendor code, icons, help text, file formats or trademarks.

## Where to start

Open issues labelled `good first issue`. For anything larger, open an issue first so we can agree on the approach.
