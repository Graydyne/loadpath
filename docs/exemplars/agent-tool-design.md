# Agent tool design: the published rules, and Loadpath's MCP server and CLI against them

Loadpath's agent interface is its MCP server (`packages/mcp`, 17 tools) and its CLI
(`apps/cli`). This file turns the AI labs' published guidance on tool and MCP design into
concrete rules, audits every tool and command against them, and records what was changed, what
was measured and what is still open. Sources were read on 2026-12-03.

## Sources

| #   | Source                                                                                                                                                                                                                                                                                                                                                                                                                                       | Date                      | Read                                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | Anthropic, [Writing effective tools for agents — with agents](https://www.anthropic.com/engineering/writing-tools-for-agents)                                                                                                                                                                                                                                                                                                                | 2025-09-11                | ok                                                                                                                                                                                                                                                                             |
| A2  | Anthropic, [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)                                                                                                                                                                                                                                                                                                                                          | 2025-11-04                | ok                                                                                                                                                                                                                                                                             |
| A3  | Anthropic, [Introducing advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) (tool search, programmatic tool calling, tool use examples)                                                                                                                                                                                                                                                                              | 2025-11-24                | ok                                                                                                                                                                                                                                                                             |
| A4  | Anthropic, [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)                                                                                                                                                                                                                                                                                                  | 2025-09-29                | ok                                                                                                                                                                                                                                                                             |
| A5  | Anthropic, [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)                                                                                                                                                                                                                                                                                                                                      | 2024-12-19                | ok                                                                                                                                                                                                                                                                             |
| A6  | Anthropic docs, [Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) (the old `implement-tool-use` URL redirects here)                                                                                                                                                                                                                                                                                 | undated                   | ok                                                                                                                                                                                                                                                                             |
| A7  | Anthropic docs, [Strict tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use)                                                                                                                                                                                                                                                                                                                             | undated                   | ok                                                                                                                                                                                                                                                                             |
| A8  | Anthropic docs, token-efficient tool use (`/tool-use/token-efficient-tool-use`)                                                                                                                                                                                                                                                                                                                                                              | n/a                       | **failed**: the page is gone and redirects to the model migration guide. The launch post ([claude.com/blog/token-saving-updates](https://claude.com/blog/token-saving-updates), 2025-03-13) describes a Claude 3.7 beta header. Treated as legacy; nothing here depends on it. |
| M1  | MCP spec 2026-07-28, [Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) (annotations, structured content, output schema, resource links, errors, naming)                                                                                                                                                                                                                                                         | 2026-07-28                | ok                                                                                                                                                                                                                                                                             |
| M2  | MCP spec 2026-07-28: [progress](https://modelcontextprotocol.io/specification/2026-07-28/basic/utilities/progress), [cancellation](https://modelcontextprotocol.io/specification/2026-07-28/basic/utilities/cancellation), [elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation), instructions (now in `server/discover`), [tasks extension](https://modelcontextprotocol.io/extensions/tasks/overview) | 2026-07-28                | ok                                                                                                                                                                                                                                                                             |
| O1  | OpenAI, [Function calling guide](https://developers.openai.com/api/docs/guides/function-calling) (best practices)                                                                                                                                                                                                                                                                                                                            | undated                   | ok                                                                                                                                                                                                                                                                             |
| O2  | OpenAI, [A practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)                                                                                                                                                                                                                                                                                                | 2025-04-07 (PDF metadata) | ok                                                                                                                                                                                                                                                                             |
| O3  | OpenAI, [Agents SDK: tools](https://openai.github.io/openai-agents-python/tools/)                                                                                                                                                                                                                                                                                                                                                            | undated                   | ok                                                                                                                                                                                                                                                                             |
| G1  | Google, [Gemini function calling](https://ai.google.dev/gemini-api/docs/function-calling) (redirects to aistudio.google.com/docs/function-calling)                                                                                                                                                                                                                                                                                           | undated                   | ok                                                                                                                                                                                                                                                                             |

The Anthropic blog posts, O1, O3 and G1 came back through a fetch tool that summarises pages;
quotes from them are very likely verbatim but were not checked character by character. The
Anthropic docs pages, the MCP spec and the OpenAI PDF were read as page text.

## Rules

Each rule names the sources that state it.

**Choosing tools**

- **R1. Few tools, one per workflow, no overlap.** Build tools for the main workflows rather
  than one per endpoint; merge calls that always come in sequence; overlapping tools confuse
  more than many distinct ones (O2: 15+ distinct tools work, fewer than 10 overlapping ones
  fail). Rough ceilings: under 20 at the start of a turn (O1), 10 to 20 (G1). (A1, A4, A6, O1,
  O2, G1)
- **R2. Load definitions on demand past about 10 tools.** Tool search with deferred loading
  cut definition tokens by 85% in A3 and raised accuracy (Opus 4.5: 79.5% to 88.1%). Names and
  descriptions are what search matches. (A3, O1)
- **R3. Let the agent compose in code when intermediate results are big.** Programmatic tool
  calling and code-execution APIs keep intermediate results out of the context (A3: −37%
  tokens; A2: 150k to 2k). Tools called from code need documented, exact return formats and
  must be safe to retry. (A2, A3)

**Writing definitions**

- **R4. Namespace names by service.** `asana_search`, `jira_search`; MCP clients that combine
  servers should disambiguate by prefixing. Names: `^[a-zA-Z0-9_-]{1,128}$` for the Claude API
  (no dots, though MCP allows them). (A1, A6, M1)
- **R5. Describe each tool as you would to a new hire.** At least 3 to 4 sentences: what it
  does, when to use it, what it does not do, input formats, edge cases. This is "by far the
  most important factor" (A6). Pass the "intern test" (O1). (A1, A5, A6, O1, G1)
- **R6. Show examples of complex inputs.** 1 to 5 realistic examples per tool raised accuracy
  on complex parameters from 72% to 90% (A3). The Claude API has an `input_examples` field;
  MCP has no equivalent, so examples go in the description or the schema's `examples`. Each
  costs about 100 to 200 tokens (A6). (A3, A6)
- **R7. Make bad calls hard to make.** Unambiguous parameter names (`user_id`), enums,
  required fields, `additionalProperties: false`, no parameters the server already knows,
  arguments that rule out contradictions ("poka-yoke"). (A1, A5, A7, O1, G1)
- **R8. Strict schemas.** `strict: true` makes inputs match the schema by constrained sampling
  (A7, O1); it is a client-side API flag that MCP cannot set. What a server can do is publish
  schemas inside the strict subset (closed objects, no unsupported keywords) and validate every
  input itself (M1: servers MUST validate inputs). (A7, O1, O3, M1)

**Shaping replies**

- **R9. Return meaning, not identifiers.** Names over UUIDs, "eschew low-level technical
  identifiers"; return what the next step needs. (A1, A6)
- **R10. Let the agent choose the detail.** A `response_format` of concise or detailed (A1: 206
  vs 72 tokens in their example).
- **R11. Bound every reply and say how to get more.** Pagination, filtering, truncation with
  sensible defaults; Claude Code caps replies at 25,000 tokens. Never truncate silently. (A1,
  A4)
- **R12. Structured output beside readable text.** A tool with structured results SHOULD also
  return them serialized as text; with an `outputSchema`, every result MUST conform. (M1)
- **R13. Link large blobs, don't inline them.** Return `resource_link`s or lightweight
  references (paths, URIs) and load content on demand. (A4, M1)
- **R14. Errors that teach.** Tool execution errors go back in the result with `isError: true`
  so the model can correct itself; protocol errors are only for unknown tools and malformed
  requests. Messages say what to change, with an example. (A1, A6, M1, O3, G1)

**Long work and safety**

- **R15. Progress for long calls.** If the client sent a `progressToken`, send
  `notifications/progress` whose `progress` always increases, with a message; rate-limit them;
  stop when the request ends. (M2)
- **R16. Honour cancellation.** On `notifications/cancelled` (or a closed stream over HTTP) the
  server SHOULD stop the work and free resources, and send nothing more for that request. (M2)
- **R17. Server instructions: what descriptions cannot say.** Cross-tool workflow and
  constraints, without repeating the tool descriptions. (M2)
- **R18. Mark risk.** Annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`,
  `openWorldHint`) are hints clients must not trust from unknown servers; still, rate every
  tool's risk and put irreversible actions behind confirmation. (M1, O2, O3)
- **R19. Ask the user through the client, not the model, for missing input.** Elicitation
  (flat forms; never for secrets). In 2026-07-28 it is an `InputRequiredResult` the client
  answers on retry. (M2)
- **R20. Evaluate with realistic multi-step tasks and read the transcripts.** Measure accuracy,
  calls, errors and tokens; iterate on held-out tasks. (A1)

### Where the sources disagree, and what Loadpath follows

- **Tool count.** OpenAI and Gemini give ceilings (20, 10 to 20); Anthropic defers loading past
  10; O2 says overlap matters more than count. Loadpath follows O2 and A1: 17 distinct tools, no
  merges for their own sake. Claude Code already defers them (every eval transcript starts with
  a `ToolSearch` that loads 8 or 9), so the per-tool definition size is what is paid.
- **How to consolidate.** A6 suggests one tool with an `action` parameter; A1 one tool per
  workflow; O1 merging calls always made in sequence. Loadpath uses the workflow form for setup
  (`study_apply` takes a batch of setup commands, each a typed object) and keeps reads apart,
  because an `action` switch would put every command's schema in one `oneOf`.
- **Text or structured replies.** M1 wants structured content plus its JSON as text; A1 and A5
  favour concise readable text; O1 just says "return a string". **Measured:** Claude Code
  2.1.336 shows the model `structuredContent` (serialized) _instead of_ the text when a reply
  has both (a probe server returned both; the transcript's `tool_result` held only the JSON).
  So Loadpath keeps its readable, verdict-first text alone by default and adds
  `structuredContent` only when the agent asks for `format: "json"`. It declares no
  `outputSchema`, since that would oblige structured content on every reply. Rechecked in
  2.1.337's code: content wins over structuredContent only behind the
  `mcp_content_over_structured` gate; declaring schemas on four result tools also grew tools/list
  from about 40k to about 250k characters. Revisit when Claude Code shows content over
  structuredContent by default (`agent-interface.test.ts` holds the rule). The JSON replies of
  `results_summary`, `study_run`, `results_probe` and `study_snapshot` are encoded by one
  contracts schema each (`packages/mcp/src/output.ts`); `json-replies.test.ts` validates them.
- **Strict mode.** OpenAI makes every field required with `null` for optional; Anthropic
  allows optional fields but a JSON Schema subset; MCP allows all of 2020-12. Loadpath keeps
  optional fields optional, closes every object, and avoids `$ref` in tool schemas (some
  clients do not resolve it), relying on server-side decoding for the rest.
- **Names.** MCP allows dots; the Claude API does not. Loadpath's names are snake_case.

## Audit

State as of this change. "Done" rows were changed here, test first; "Proposed" rows need work
outside this change (see Server and contract changes).

| Rule | Current state                                                                                                                                                                                                                                                 | Gap                                                                                                                                                                                                                                               | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1   | 17 tools (`server.ts:12`): 8 setup (`tools/setup.ts`), 7 results (`tools/results.ts`), 2 reference (`tools/reference.ts`). `study_apply` batches all setup commands; `study_run` returns the summary so `results_summary` is only needed to wait or re-read.  | Mild overlap: `study_check` repeats what every `study_apply` reply ends with. No eval run called `commands_describe` (18 transcripts).                                                                                                            | None. Overlaps are deliberate and described ("a separate check is not needed"). Keep 17.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R2   | Claude Code defers the tools; each eval loads 8 or 9 by `ToolSearch`.                                                                                                                                                                                         | Definitions were 30,974 characters (≈7.7k tokens); `geometry_query` 8,829 and `results_probe` 6,213 because the selector schema was inlined two or three times, with `prefixItems` copies of `items`.                                             | **Done.** `compactSchema` (`schemas.ts:196`) says each nested description once, folds uniform tuples into `items`, drops ±MAX_SAFE_INTEGER bounds; `geometry_query` advertises only `target` (the `query` shorthand still works). 24,913 characters (−20%). A budget test holds it (`agent-interface.test.ts`).                                                                                                                                                                                             |
| R3   | `study_apply` batches setup; `study_sweep` runs N studies in one call; the CLI runs JSON scripts (`loadpath run`).                                                                                                                                            | No code-execution API. A Loadpath task is 5 to 10 calls whose replies are small (median under 2k characters), so the composition tax is low.                                                                                                      | None now. The CLI script (`apps/cli/src/commands/run.ts`) is the code path for batch work.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R4   | Unprefixed snake_case names (`geometry_import`, `study_run`, …); a test enforces `^[a-z][a-z0-9_]{0,63}$` (`tools.test.ts`).                                                                                                                                  | No `loadpath_` prefix. Every MCP client in `mcp-clients.ts` prefixes with the server name (`mcp__loadpath__study_run` in Claude Code).                                                                                                            | None; renaming breaks the skill, evals and users' allow-lists for no gain. Open question.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R5   | Every description is 3+ sentences: what, when, what not, failure modes (test: >80 characters, `tools.test.ts`).                                                                                                                                               | `study_apply` listed 29 examples without saying when to use each support or load kind. In 2 of 2 baseline runs of `bracket-bolt-pull` the agent put a `force` on a bolt hole instead of a `bearing` load; the playbook never mentioned `bearing`. | **Done.** `study_apply` names each support and load kind and when to use it (`tools/setup.ts:232`); the playbook has a Loads section (`skill/loadpath-fea.md`, copy in `skills/loadpath-fea/references/playbook.md`); SKILL.md says a bolt load is `bearing`.                                                                                                                                                                                                                                               |
| R6   | Examples come from the contracts catalog: schema `examples`, and the `study_apply` description (`schemas.ts:64`). `commands_describe` gives every command's examples.                                                                                         | 29 examples in `study_apply` (over the 1 to 5 advice, but it multiplexes 12 commands).                                                                                                                                                            | **Done.** One example per setup command plus each load kind (16).                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R7   | Schemas generated from contracts (`commandArgsSchema`, `schemas.ts:37`), enums for kinds, fields and views; `additionalProperties: false`; units are strings parsed at the boundary with fixes.                                                               | None found.                                                                                                                                                                                                                                       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R8   | Closed objects; inputs decoded server-side with Effect Schema; MCP-layer arguments checked in `parseApply` and `history_undo`.                                                                                                                                | `strict` cannot be set by the server. Contracts emit `prefixItems` (outside some strict subsets).                                                                                                                                                 | **Done** for tool schemas (`compactSchema` removes uniform `prefixItems`). Vec3 tuples are now `items` + min/max 3.                                                                                                                                                                                                                                                                                                                                                                                         |
| R9   | Names everywhere: features (`hole1`, `face.top`), place words in verdicts ("the top of the base, next to hole1"), item labels; a server test forbids face ids in human text. Face ids appear only in brackets after names in `geometry_query`.                | None.                                                                                                                                                                                                                                             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R10  | `format: "text" \| "json"` on every reply-heavy tool (`FORMAT_PROPERTY`, `schemas.ts:26`).                                                                                                                                                                    | Named `format`, not `response_format`; same idea.                                                                                                                                                                                                 | None; renaming would churn the skill and CLI for no measured gain.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R11  | `geometry_query` shows 30 matches and says "Showing 30 of N. Narrow with …" (`format/study.ts:40`); sweeps capped by the user's limit with a split fix; snapshot shows recent history. Largest reply is `skill_reference` (≈2.6k tokens), read once per task. | No test bounds reply sizes.                                                                                                                                                                                                                       | Proposed: add the scripted transcript (`pnpm --filter @loadpath/evals measure`) to CI with per-reply ceilings.                                                                                                                                                                                                                                                                                                                                                                                              |
| R12  | `format: "json"` returned JSON text only; no `structuredContent`, no `outputSchema`.                                                                                                                                                                          | Code clients got no parsed object.                                                                                                                                                                                                                | **Done.** `json()` (`tool.ts:109`) adds `structuredContent` (lists wrapped as `{result}`); text replies carry none; no `outputSchema` (see disagreements). Tested.                                                                                                                                                                                                                                                                                                                                          |
| R13  | `results_render` inlines a PNG (≈86k base64 characters; billed as an 800×600 image, about 640 tokens); `report_export` and `study_save` returned only a path in text.                                                                                         | Files the tool wrote were not linked.                                                                                                                                                                                                             | **Done** for files: `report_export` and `study_save` add a `resource_link` with a `file://` URI (`fileLink`, `tool.ts:140`); Claude Code shows it as one line. The render stays inline: the agent needs to look at it. Proposed: `results.render { path }` (server).                                                                                                                                                                                                                                        |
| R14  | Every error is `{code, message, fix}` plus `Retry: safe \| after-fix \| never` (`format/study.ts:18`); `study_apply` names the failing `commands[i]` and rolls back.                                                                                          | A `format: "json"` call that failed answered in text; `study_apply`'s JSON failure lacked `retry`; `study_apply` replies never said when a change left the last run's results stale (2 of 18 baseline runs reported stale results).               | **Done.** `failureAs` (`tool.ts:120`) answers JSON calls with `{ok: false, error: {code, message, fix, retry}}`, the shape `loadpath --json` prints, through `errorReply`; `study_apply` adds "Results: the last run no longer matches this setup. Run study_run again …" (`tools/setup.ts:228`).                                                                                                                                                                                                           |
| R15  | `study_run`, `study_sweep` and `results_summary` forward `run.progress` events as MCP progress (`jobs.ts`, `server.ts:88`), monotonic.                                                                                                                        | No progress for `geometry_import`, `study_open` or `report_export` (seconds each); solving reports one stage with no percentage inside it.                                                                                                        | Proposed (server): progress events for import, open and report, and solver sub-progress.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R16  | `study_cancel` stops a run or sweep. A cancelled MCP request kept waiting up to `waitMs` and **kept sending progress** for it (test showed 4 notifications after the abort).                                                                                  | Spec violation; and resources held by a dead request.                                                                                                                                                                                             | **Done.** `ToolContext.signal` (`tool.ts:54`): progress stops at once and the wait returns; the run keeps going (by design, see open questions). Tested.                                                                                                                                                                                                                                                                                                                                                    |
| R17  | `INSTRUCTIONS` (`instructions.ts`, ≈560 tokens): the loop, retry rules, AgentsPaused, the "still running" contract; a test checks every named tool exists.                                                                                                    | Some repetition of `study_run`'s description.                                                                                                                                                                                                     | None; the repetition is the one rule agents must not miss.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R18  | Five effect categories map to hints (`tool.ts:91`); each hint is justified in `tool-annotations.json`, held to `tools/list` by `validate-skills.ts`. `study_apply` and `history_undo` non-destructive; `study_open` and `geometry_import` destructive.        | None.                                                                                                                                                                                                                                             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R19  | No elicitation. Ambiguous re-matches report `needs-confirmation` in text; `AgentsPaused` tells the agent to ask the user.                                                                                                                                     | Client support is uneven and the 2026-07-28 mechanism changed.                                                                                                                                                                                    | None now. Open question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R20  | `evals/` drives Claude Code against 9 task prompts and checks the final study and the answer.                                                                                                                                                                 | Recorded only pass, turns and cost. The `untouched` check counted mesh refinements as supports or loads (contrary to its doc), and item kinds were plain strings.                                                                                 | **Done.** The runner records token usage and each Loadpath tool call (`evals/src/transcript.ts`); `pnpm --filter @loadpath/evals measure` gives a model-free transcript of sizes; `untouched` looks at supports and loads only; a load check may list equivalent types (force or remote); `bracket-bolt-pull` no longer demands a bearing load along the hole axis, which the session refuses, and a task test now rejects any such bearing check; item kinds and geometry states are typed from contracts. |

### CLI

| Rule                   | Current state                                                                                                                                            | Gap                                                                                                                                                                          | Fix                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Machine output         | `--json` on run, check, sweep, render, report, commands: one JSON document on stdout, notes on stderr (`apps/cli/src/cli.ts:71`); exit codes 0/1/2/3.    | JSON only on request; no NDJSON (no command streams).                                                                                                                        | None; open question on JSON by default when stdout is not a TTY.                                                                                                                                                   |
| Mirror of MCP          | `run --json` failure is `{ok: false, failed: {index, cmd, error}}`, as `study_apply` JSON; summaries are the same `ResultSummary`; errors carry `retry`. | Error `code` is `error.code ?? error.kind` (`cli.ts:88`): usage errors say `"usage"`, other CLI-only failures `"failed"`, neither in the `LoadpathErrorCode` union MCP uses. | Proposed (contracts): codes for the CLI-only failures (port in use, unreadable client config), `CliError.code: LoadpathErrorCode` with usage errors as `InvalidArguments`, and `retry` derived from `ERROR_RETRY`. |
| Schema introspection   | `loadpath commands [name] [--json]` prints the catalog, examples and JSON Schema (`commands/catalog.ts`), as `commands_describe` does.                   | None.                                                                                                                                                                        | —                                                                                                                                                                                                                  |
| Dry run                | `loadpath check` validates a study; MCP has `study_apply dry_run`.                                                                                       | `loadpath run` has no `--dry-run`.                                                                                                                                           | Proposed: `run --dry-run` stops before `study.run` and prints the check.                                                                                                                                           |
| Input hardening        | Paths resolve against the script or study folder; commands decoded by contracts; usage errors name the flag and an example.                              | None found.                                                                                                                                                                  | —                                                                                                                                                                                                                  |
| No interactive prompts | None; Ctrl-C cancels a run, a second quits.                                                                                                              | None.                                                                                                                                                                        | —                                                                                                                                                                                                                  |
| Skill                  | `skills/loadpath-fea` (SKILL.md + playbook copy) installs with the plugin; `pnpm skills:validate` keeps it in sync.                                      | None.                                                                                                                                                                        | —                                                                                                                                                                                                                  |

## Measurements

Measured on 2026-12-03. Tokens are estimated as characters / 4; the eval's token counts are
billed usage.

### Tool definitions (what `tools/list` puts in the prompt)

`pnpm --filter @loadpath/evals measure`: name, description and input schema of each tool.

| Tool                | Before (chars / ≈tokens) | After (chars / ≈tokens)   |
| ------------------- | ------------------------ | ------------------------- |
| geometry_import     | 921 / 231                | 890 / 223                 |
| geometry_query      | 8,829 / 2,208            | 4,788 / 1,197             |
| study_apply         | 4,001 / 1,001            | 3,390 / 848               |
| study_check         | 663 / 166                | 632 / 158                 |
| study_snapshot      | 708 / 177                | 677 / 170                 |
| history_undo        | 963 / 241                | 963 / 241                 |
| study_save          | 732 / 183                | 701 / 176                 |
| study_open          | 638 / 160                | 607 / 152                 |
| study_run           | 901 / 226                | 870 / 218                 |
| study_cancel        | 443 / 111                | 443 / 111                 |
| results_summary     | 753 / 189                | 722 / 181                 |
| results_probe       | 6,213 / 1,554            | 5,116 / 1,279             |
| results_render      | 1,303 / 326              | 1,303 / 326               |
| study_sweep         | 1,893 / 474              | 1,798 / 450               |
| report_export       | 623 / 156                | 623 / 156                 |
| commands_describe   | 930 / 233                | 930 / 233                 |
| skill_reference     | 460 / 115                | 460 / 115                 |
| **All 17**          | **30,974 / 7,744**       | **24,913 / 6,229 (−20%)** |
| Server instructions | 2,254 / 564              | 2,254 / 564               |

### Typical replies (scripted transcript on the L bracket)

| Call                        | Before (chars / ≈tokens) | After                             | Note                                                     |
| --------------------------- | ------------------------ | --------------------------------- | -------------------------------------------------------- |
| skill_reference             | 9,606 / 2,402            | 10,447 / 2,612                    | +Loads section (bearing guidance, stale-result rule)     |
| commands_describe (all)     | 4,540 / 1,135            | 4,540 / 1,135                     | never called in 36 eval runs                             |
| commands_describe load.add  | 8,813 / 2,204            | 8,401 / 2,101                     |                                                          |
| geometry_import             | 776 / 194                | 776 / 194                         |                                                          |
| geometry_query (list all)   | 1,373 / 344              | 1,373 / 344                       |                                                          |
| geometry_query holes        | 303 / 76                 | 303 / 76                          |                                                          |
| study_apply (unit error)    | 308 / 77                 | 308 / 77                          |                                                          |
| study_apply                 | 414 / 104                | 414 / 104                         | +1 line (≈25 tokens) when it makes results stale         |
| study_check                 | 33 / 9                   | 33 / 9                            |                                                          |
| study_snapshot              | 1,671 / 418              | 1,671 / 418                       |                                                          |
| study_snapshot json         | 5,352 / 1,338            | 5,675 / 1,419                     | growth from concurrent server changes (bbox, nextLabels) |
| study_run / results_summary | 1,405 / 352              | 1,405 / 352                       |                                                          |
| results_summary json        | 2,141 / 536              | 2,140 / 535                       | now also as structuredContent                            |
| results_probe hole1         | 407 / 102                | 407 / 102                         |                                                          |
| results_render vonMises     | 286 / 72 + PNG           | 286 / 72 + PNG                    | 800×600 image, about 640 tokens as an image              |
| report_export, study_save   | 287 / 72, 114 / 29       | same + one link line (≈20 tokens) | `resource_link`                                          |

### Real agent (Claude Code 2.1.336, claude-opus-5-5, `pnpm --filter @loadpath/evals eval`)

9 tasks, 2 repeats each, before and after, scored with the same corrected checker (the
`untouched` fix and the load-type lists, see R20). The eval agent inherits the machine's global
Claude Code settings, the same on both sides.

| Runs           | Pass  | Loadpath calls | Tool errors | Turns | Input tokens (billed, incl. cache) | Output tokens | Cost  |
| -------------- | ----- | -------------- | ----------- | ----- | ---------------------------------- | ------------- | ----- |
| Before (2 × 9) | 15/18 | 137            | 2           | 195   | 6.35 M                             | 49.2 k        | $5.46 |
| After (2 × 9)  | 17/18 | 188            | 5           | 255   | 7.11 M                             | 58.0 k        | $5.65 |

What changed in behaviour, from the transcripts:

- **Stale results**: 2 of 18 before (the agent tried a variant, changed the setup back and
  reported the old run), 0 of 18 after; in `hook-coat` the new `study_apply` line made the
  agent run again before answering.
- **Bolt loads**: before, the agent never chose `bearing` (it put a `force` on the hole in both bolt-pull runs);
  after, it chose `bearing` first in both bolt-pull runs. The server refused it (the pull runs
  along `hole2`'s axis, which a bearing load cannot carry), and the agent switched to an axial
  force or a remote load. That exposed a task bug: `bracket-bolt-pull` demanded a bearing load
  the session refuses, so it could never pass. These two refusals are 2 of the 5 tool errors.
- **More calls after**: `results_probe` 13 → 42 and `results_summary` 4 → 12, concentrated in
  two runs that refined the mesh and explored the result. Under 9 parallel tasks, refined solves
  outlasted the 50 s wait, hence extra `results_summary` calls. Nothing in this change targets
  probing, and the server changed underneath the after runs (other agents' work), so this is not
  attributed to the interface change.

Two repeats per task is too few to call the pass-rate difference significant. The token
reduction in definitions is measured exactly; its effect on billed tokens is smaller than the
run-to-run spread (Claude Code's own prompt dominates input tokens).

## Server and contract changes proposed

1. **Progress for every long command** (`apps/server`, `apps/server/src/pipeline` owners):
   emit `run.progress`-style events, e.g. `job.progress { kind: "import" | "open" | "report",
stage, pct }`, during `geometry.import` (tessellation), `study.open` (re-import and
   re-match) and `report.export` (renders), and finer `pct` inside `solving` (from CalculiX's
   iteration output). The MCP layer already forwards any `run.progress` it sees for the call
   it is serving; it would subscribe to the new kind the same way.
2. **`results.render { path? }`** (contracts + server): write the PNG and answer
   `{ path, bytes, annotations }` without base64, so an agent that only needs a file for the
   user gets a `resource_link` instead of 86k characters, and `loadpath render` shares the code.
3. **Server-side `study.apply`** (already planned): fold the commands in memory and commit once,
   which makes `dry_run` and rollback exact and removes N round trips.
4. **Session-owned run attachment** (already planned): replaces `jobs.ts` and the snapshot
   polling in `results_summary`.
5. **Contracts error codes for the CLI** (see CLI table), so every `--json` error is a
   `LoadpathErrorCode` and its `retry` comes from `ERROR_RETRY`.
6. **Advertise canonical query kinds only** (contracts): the `kind` enum lists 13 aliases next
   to 10 kinds; decoding already maps aliases, so the schema could list the 10 and the
   description could mention plurals.

## Open questions

- Should cancelling an MCP request (Esc in Claude Code) also cancel the run? Today it stops the
  wait and the progress, and the run keeps going, because some clients cancel on their own
  timeout and a retry then attaches to the run instead of starting over. `study_cancel` is the
  explicit stop.
- Rename the tools with a `loadpath_` prefix? Clients already prefix by server name.
- JSON by default when stdout is not a TTY (CLI)?
- Elicitation for ambiguous re-matches once clients support the 2026-07-28 form?
- The MCP tasks extension (`io.modelcontextprotocol/tasks`) could replace the "still running"
  contract for runs and sweeps once clients declare support.
