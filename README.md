# Loadpath

Loadpath is an open-source, agent-native structural analysis (FEA) app. Describe a part, how it is held and what loads it carries, and Loadpath returns a verified answer: does it hold, by how much, and how sure we are. It runs as a desktop app, a web app, a CLI and an MCP server, all driven by one command layer, on top of Gmsh and CalculiX.

See [docs/PRD.md](docs/PRD.md) for the product and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the packages fit together.

## Getting started

```sh
scripts/setup-tools.sh   # CalculiX and Gmsh into .tools/env (needs micromamba)
pnpm install
pnpm check               # format, lint, typecheck, tests
```

## Connect an AI agent

Loadpath has no built-in chat: you bring your own agent (Claude Code, Claude Desktop, Cursor,
Codex, Gemini CLI or any MCP client) and it drives Loadpath through the MCP server
`loadpath mcp`. When the Loadpath app is running the agent works in it while you watch;
otherwise it gets a headless session in its working folder.

Register the server with one command per client. It edits only the client's user-level config,
keeps every other server, and running it again changes nothing; `--dry-run` prints the change
instead of making it:

```sh
loadpath mcp setup claude           # Claude Code: ~/.claude.json (user scope)
loadpath mcp setup claude-desktop   # Claude Desktop: claude_desktop_config.json
loadpath mcp setup cursor           # Cursor: ~/.cursor/mcp.json
loadpath mcp setup codex            # Codex: ~/.codex/config.toml
loadpath mcp setup gemini           # Gemini CLI: ~/.gemini/settings.json
```

Without a global `loadpath` command, run it from the clone instead
(`node apps/cli/bin/loadpath.js mcp setup claude`): the entry then starts Node and the CLI script
by absolute path. Claude Desktop and Cursor always get absolute paths, because apps started from
the Dock or Start menu do not see your shell's `PATH`. Restart the agent afterwards.

### Plugins

`skills/` is a Claude Code and Cursor plugin: the `loadpath` MCP server (`loadpath mcp`, which
needs `loadpath` on your `PATH`) plus the `loadpath-fea` skill, the setup-run-report workflow with
the full playbook the `skill_reference` tool serves. In Claude Code:

```text
/plugin marketplace add /path/to/loadpath
/plugin install loadpath@loadpath
```

Use the plugin or `loadpath mcp setup claude`, not both, or Claude Code starts two servers. To
drop the manual entry: `claude mcp remove --scope user loadpath`.

### What the agent can do

Every tool declares `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`,
with a one-line reason for each in `packages/mcp/tool-annotations.json`: reads and queries are
read-only, runs only add results, study edits and undo are not destructive (local, recorded in
history, undoable), importing geometry or opening a study can replace what is open, saves and
reports overwrite files, and nothing reaches the network. Faces are picked by name, by
a query, or by a CadQuery-style selector string such as `{"query": "%CYLINDER and |Z"}` (see
`docs/ARCHITECTURE.md`). `pnpm skills:validate` checks the plugins and annotations; `pnpm test`
runs the same checks.

## Verification

<!-- verification:start -->

**16 of 16 cases pass; 2 more pending (they need analysis types Loadpath does not have yet).** Every case runs through the product path (STEP import, commands, `study.run`, `results.probe`) and is compared with a closed-form solution (displacement within 2 %, stress within 5 %) or, for the `ccx-*` cases, with the reference results of CalculiX's own test decks (within 3 %); the equilibrium check must pass. Tier 3 cross-checks against an independent CalculiX deck: 4 of 4 pass. CalculiX's own test decks run with Loadpath's ccx: 12 of 12 match their reference results. Full tables, mesh sizes and sources: [benchmarks/REPORT.md](benchmarks/REPORT.md). Run it with `pnpm bench`.

| Case                                                        | Result                             |
| ----------------------------------------------------------- | ---------------------------------- |
| Bar in axial tension                                        | pass                               |
| Cantilever under an end load                                | pass                               |
| First natural frequency of a cantilever                     | pending (needs H3 modal analysis)  |
| Cantilever under its own weight                             | pass                               |
| Deep cantilever with an end load                            | pass                               |
| Torsion of an elliptic shaft                                | pass                               |
| Euler buckling of a pinned column                           | pending (needs H4 linear buckling) |
| Thick-walled cylinder under internal pressure (Lamé)        | pass                               |
| Slender cantilever under self-weight                        | pass                               |
| Plate with a central hole in tension (stress concentration) | pass                               |
| Simply supported square plate under uniform pressure        | pass                               |
| Thick-walled sphere under internal pressure                 | pass                               |
| Torsion of a circular shaft                                 | pass                               |
| code_aster SSLV04: hollow cylinder, plane stress            | pass                               |
| code_aster SSLV100: hollow cylinder, plane strain           | pass                               |
| NAFEMS LE1: elliptic membrane                               | pass                               |
| CalculiX test beam under tip shear                          | pass                               |
| CalculiX test beam under end tension                        | pass                               |

<!-- verification:end -->
