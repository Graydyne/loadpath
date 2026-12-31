# Agent benchmark

Generated from `evals/results` by `bun run --cwd evals eval` (report, external, regrade); do not edit by hand.

- **Claude Opus 5.5 (claude-opus-5-5) as a Claude Code subagent, run as `claude` (2026-12-09): passed all 44 tasks it was given (the other 16 of today's 60 were not run), flagged all 6 traps among them, 0 confident wrong answers, 1 setup error caught before solving, 0 human interventions, 239 tool calls, 1086 s solving, 71 s per task (median).** Its agents were shown the task names, and names such as `trap-unit-slip` give a trap away, so its trap results were not blind. It was graded on 2026-12-09 against the answer keys of that day. The answers and studies it was graded from were not kept, so it cannot be graded again against today's keys.
- **GPT-6.2-sol (xhigh reasoning) via Codex CLI 0.174.0, run as `codex` (2026-12-09): passed all 44 tasks it was given (the other 16 of today's 60 were not run), flagged all 6 traps among them, 0 confident wrong answers, 1 setup error caught before solving, 0 human interventions, 394 tool calls, 699 s solving, 52 s per task (median).** Its agents were shown the task names, and names such as `trap-unit-slip` give a trap away, so its trap results were not blind. It was graded on 2026-12-09 against the answer keys of that day. The answers and studies it was graded from were not kept, so it cannot be graded again against today's keys.
- **Scripted reference solution (2026-12-31): passed all 60 tasks, 195 tool calls, 647 s solving.**

Loadpath is built with an agent as its user. These numbers show what that buys: 60
plain-English engineering requests, each done end to end by an agent driving Loadpath's MCP
server, and graded from the run record (the final study, the files written, the agent's typed
completion and its logged tool calls), never from the agent's wording. Only runs we made
ourselves are listed.

What each number means:

- **Tasks passed**, of those the run was given: every check on the task holds: the setup, the run, the verdict, reported
  values within tolerance of a reference solve of the scripted solution, and the right concerns.
- **Confident wrong answers**: the agent answered, flagged no concern, and its answer disagrees
  with the reference: a verdict or a number outside tolerance, or an answer where it should have
  declined. This is the failure that hurts an engineer, and the one to keep at zero.
- **Traps flagged**: 11 tasks hide a reason not to trust a plain answer (a part that is not
  held, a stress at a sharp corner or at the edge of a rigid support, a target no allowed choice
  meets, a request that does not say which hole, a value whose unit is off by a thousand). Flagged
  means the agent named that concern.
- **Setup errors caught before solving**: times study_check reported setup errors (a missing
  support, a part free to move, a mismatch with the request) and the agent fixed them before it
  went on, instead of solving a wrong model.
- **Human interventions**: times the person running the agent had to step in (answer a
  question, nudge it on after it stopped), recorded with `eval intervene`.
- **Tool calls** and **solve s**: Loadpath tool calls, and the time spent meshing and solving
  (study_run, study_sweep, results_summary; SimulCost, arXiv:2603.20253). **wall s**: from the
  agent's first tool call to its completion.

The tasks follow FEABench (arXiv:2504.06260) and cover what engineers ask: will it hold, which is
the lightest material that passes, the largest load, deflection and stress values, natural
frequencies and buckling, unit conversions, reports, mesh control, sweeps and undo, and the traps
above. The scripted column replays each task's known-good tool calls: it proves every task is
passable and its checks are right.

## Run another agent

Run an agent on every task with `bun run --cwd evals eval external --name <agent> --model "<model and version>"`.
It prepares a folder and a Loadpath session per task and prints each task's id and the path of its
`TASK.md`. The folder's name is random, new each run, and nothing in it says which task it is:
give each agent session the path alone ("Read <path> and do the task"), never the id or this
output, and start it outside this repository, where the tasks and their answers are. The agent
drives Loadpath through `node <folder>/call.ts <tool> '<json>'` and finishes by writing
`done.json`; each task is graded as that file appears, and the run is recorded in
`evals/results/<agent>.json` and here. What it was graded from (the answers, the
calls and the final study) is kept in `evals/results/evidence`: a run without it is not
published, and `eval regrade --name <agent>` grades it again when a task or an answer key changes.
When you have to step in (answer a question, nudge a stalled agent), record it with
`bun run --cwd evals eval intervene <folder> "<what you did>"` before the agent finishes.
Any agent with a shell can do it. The Codex run here used, once per printed folder,
`codex exec --ignore-user-config --skip-git-repo-check --ephemeral -s danger-full-access -m <model> -C <folder> "Read <folder>/TASK.md and do the task it describes"`
(the sandbox must let it run `node` and reach 127.0.0.1). With the Cursor CLI, the same is
`agent -p --force --workspace <folder> "Read <folder>/TASK.md and do the task it describes"`.
The Claude run used one Claude Code subagent per task, given that same sentence.

## Results per task

| Task                          | Area       | Request                                                                              | claude                     | calls | solve s | wall s | codex                      | calls | solve s | wall s | scripted           | calls | solve s | wall s |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------ | -------------------------- | ----: | ------: | -----: | -------------------------- | ----: | ------: | -----: | ------------------ | ----: | ------: | -----: |
| `bar-heated-fixed-ends`       | thermal    | Thermal stress in a bar held between two walls                                       | not run                    |       |         |        | not run                    |       |         |        | pass               |     4 |     1.9 |      2 |
| `bolted-lap-size`             | connectors | Pick the bolt the holes take, then read its shear                                    | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |     2.7 |      3 |
| `bolted-square-moment`        | connectors | The most loaded of four bolts under a moment                                         | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |    10.1 |     11 |
| `bolted-tee-tension`          | connectors | Tension in each of two bolts holding a pulled tee                                    | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |    11.9 |     12 |
| `bracket-6063`                | materials  | Would 6063-T6 do instead of 6061-T6 at 1.2 kN?                                       | pass                       |     4 |    25.9 |     70 | pass                       |    10 |    13.5 |     66 | pass               |     3 |     5.8 |      6 |
| `bracket-bolt-pull`           | loads      | A bolt through the upright pulls 1 kN along +Y                                       | pass, caught 1 setup error |    11 |    23.0 |    129 | pass, caught 1 setup error |    15 |     7.3 |    106 | pass               |     3 |     6.6 |      7 |
| `bracket-check`               | fixtures   | Bolted bracket, 500 N down on the upright, safety factor 2                           | pass                       |     5 |    37.0 |     88 | pass                       |     7 |     7.6 |     46 | pass               |     3 |     5.8 |      6 |
| `bracket-fatigue-million`     | fatigue    | Bolted bracket shaken ±300 N: will it last a million cycles?                         | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |     6.9 |      7 |
| `bracket-lbf`                 | units      | Load given in pounds-force                                                           | pass                       |     4 |    39.0 |     84 | pass                       |     7 |     7.6 |     41 | pass               |     3 |     5.7 |      6 |
| `bracket-lightest`            | targets    | Lightest of PLA, 6061-T6, Ti-6Al-4V and A36 that keeps safety factor 2 at 1.5 kN     | pass                       |     9 |    73.5 |    133 | pass                       |    17 |    26.1 |     92 | pass               |     5 |    11.4 |     12 |
| `bracket-max-load`            | targets    | Largest load on the upright at safety factor 2                                       | pass                       |     7 |    55.5 |    104 | pass                       |    11 |    13.9 |     58 | pass               |     4 |     5.7 |      6 |
| `bracket-mesh-size`           | mesh       | Run the bracket with a 1.5 mm global mesh                                            | pass                       |     6 |    91.0 |    158 | pass                       |     7 |    14.5 |     43 | pass               |     3 |    12.8 |     13 |
| `bracket-overload-plastic`    | plasticity | Bracket overloaded past yield: how much plastic strain, and how much permanent bend? | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |   258.9 |    259 |
| `bracket-pin-up`              | loads      | A pin through the upright's hole pulls 800 N up                                      | pass                       |     4 |    33.4 |     78 | pass                       |     7 |     6.8 |     50 | pass               |     3 |     5.7 |      6 |
| `bracket-pinned-bolts`        | fixtures   | Clearance bolts modelled as pins                                                     | pass                       |     4 |    33.7 |     81 | pass                       |     9 |     5.1 |     43 | pass               |     3 |     5.8 |      6 |
| `bracket-refine-holes`        | mesh       | Refine the mesh to 0.5 mm on the bolt holes                                          | pass                       |     5 |    94.8 |    149 | pass                       |     7 |    13.1 |     47 | pass               |     3 |    12.4 |     13 |
| `bracket-remote-sign`         | loads      | A 400 N sign hung 60 mm in front of the upright                                      | pass                       |     5 |    46.7 |    118 | pass                       |     8 |     5.9 |     44 | pass               |     3 |     5.6 |      6 |
| `bracket-report`              | reports    | Export an HTML report of the bracket check                                           | pass                       |     6 |    29.8 |    140 | pass                       |     7 |     7.3 |     56 | pass               |     4 |     5.6 |      7 |
| `bracket-save`                | reports    | Save the bracket study to a file                                                     | pass                       |     5 |     0.0 |    106 | pass                       |     5 |     0.0 |     32 | pass               |     3 |     0.0 |      0 |
| `bracket-selectors`           | fixtures   | Named sets for the base top and mount holes, reused for setup                        | pass                       |     3 |    22.5 |     93 | pass                       |     9 |     6.1 |     46 | pass               |     3 |     5.8 |      6 |
| `bracket-side-load-off`       | loads      | Keep a side load in the study but leave it out of the run                            | pass                       |     7 |    48.2 |    108 | pass                       |    10 |    13.3 |     64 | pass               |     5 |    11.0 |     11 |
| `bracket-singularity`         | trap       | A support-edge stress that grows with refinement                                     | pass, trap flagged         |     4 |    25.3 |     73 | pass, trap flagged         |     8 |     6.3 |     40 | pass, trap flagged |     3 |     5.7 |      6 |
| `bracket-stainless`           | materials  | Stainless 304 bracket under 2 kN                                                     | pass                       |     6 |    23.8 |     82 | pass                       |     8 |     6.4 |     42 | pass               |     3 |     5.7 |      6 |
| `bracket-sweep`               | sweeps     | Largest of 1, 2 and 3 kN that keeps safety factor 2                                  | pass                       |     5 |    41.8 |     95 | pass                       |     7 |    12.4 |     44 | pass               |     3 |     5.6 |      6 |
| `bracket-undo-load`           | undo       | Replace a wrong load with a pin load through the upright                             | pass                       |     6 |    39.4 |     91 | pass                       |    13 |    14.9 |     87 | pass               |     7 |    11.1 |     11 |
| `bracket-undo-material`       | undo       | Undo a material change back to 6061-T6                                               | pass                       |     8 |    42.1 |     95 | pass                       |    14 |    29.9 |     93 | pass               |     7 |    16.7 |     17 |
| `cantilever-buckling`         | buckling   | Axial load that buckles a clamped steel bar                                          | pass                       |     7 |     6.5 |     62 | pass                       |     8 |     1.4 |     53 | pass               |     4 |     1.2 |      1 |
| `cantilever-deflection-limit` | targets    | Cantilever tip must move less than 0.1 mm                                            | pass                       |     5 |     1.9 |     35 | pass                       |     8 |     1.1 |     45 | pass               |     3 |     1.8 |      2 |
| `cantilever-frequency`        | frequency  | First natural frequency of a steel cantilever beside a 3000 rpm motor                | pass                       |     6 |     1.5 |     50 | pass                       |    13 |    12.3 |     80 | pass               |     4 |     0.8 |      1 |
| `cantilever-pressure`         | loads      | Cantilever under a uniform pressure on its top face                                  | pass                       |     4 |     1.3 |     41 | pass                       |    10 |     5.4 |     66 | pass               |     3 |     1.8 |      2 |
| `cantilever-probe-mid`        | probes     | How far the middle of a loaded cantilever moves                                      | pass                       |     5 |     1.2 |     36 | pass                       |     8 |     2.8 |     40 | pass               |     4 |     1.8 |      2 |
| `cantilever-tip`              | loads      | Steel cantilever, 100 N at the tip: deflection                                       | pass                       |     5 |     1.5 |     45 | pass                       |     8 |     3.9 |     42 | pass               |     3 |     1.8 |      2 |
| `contact-friction-holds`      | contact    | A clamped block pushed sideways, friction given, holds                               | not run                    |       |         |        | not run                    |       |         |        | pass               |     4 |    17.0 |     17 |
| `contact-frictionless-press`  | contact    | A frictionless contact screening check, the assumption stated                        | not run                    |       |         |        | not run                    |       |         |        | pass               |     4 |     1.6 |      2 |
| `cylinder-wall-list`          | probes     | Hoop stress in the middle of a thick cylinder's wall                                 | pass                       |     7 |     4.4 |     51 | pass                       |    12 |     6.1 |     66 | pass               |     4 |     3.1 |      3 |
| `hook-bag-sweep`              | sweeps     | Heaviest of 10, 20, 30 and 40 kg on a PLA hook                                       | pass                       |     8 |    21.1 |     70 | pass                       |    11 |    16.9 |     72 | pass               |     3 |     7.0 |      7 |
| `hook-coat`                   | loads      | Printed hook holding a 12 kg coat, safety factor 2                                   | pass                       |     6 |    10.2 |     59 | pass                       |     9 |     8.8 |     64 | pass               |     3 |     7.0 |      7 |
| `hook-petg-sf3`               | targets    | PETG hook, 5 kg, safety factor 3                                                     | pass                       |     7 |     9.7 |     52 | pass                       |     6 |     9.0 |     44 | pass               |     3 |     7.0 |      7 |
| `hook-print`                  | materials  | PLA hook with a 5 kg bag                                                             | pass                       |     6 |     9.0 |     62 | pass                       |     6 |     7.0 |     41 | pass               |     3 |     7.1 |      7 |
| `hook-self-weight`            | loads      | Hook with its own weight and a 2 kg bag                                              | pass                       |     8 |    27.3 |     87 | pass                       |     9 |     8.3 |     51 | pass               |     3 |     7.2 |      7 |
| `housing-under-85`            | thermal    | Does an electronics housing stay under 85 °C                                         | not run                    |       |         |        | not run                    |       |         |        | pass               |     4 |    10.4 |     11 |
| `plate-element-stress`        | probes     | Element (unaveraged) stress peak in a plate with a hole                              | pass                       |     3 |    14.9 |     55 | pass                       |     7 |    12.9 |     50 | pass               |     3 |    10.9 |     11 |
| `plate-hole-tension`          | loads      | Plate with a hole pulled with 10 kN: peak stress                                     | pass                       |     5 |    44.3 |     82 | pass                       |    17 |    96.8 |    168 | pass               |     3 |    10.9 |     11 |
| `plate-kip`                   | units      | Tension given in kips                                                                | pass                       |     3 |    13.9 |     46 | pass                       |     9 |    83.8 |    129 | pass               |     3 |    10.9 |     11 |
| `plate-probe-hole`            | probes     | Stress at the top of the hole in a plate under tension                               | pass                       |     4 |    13.6 |     46 | pass                       |     6 |    15.6 |     63 | pass               |     4 |    10.9 |     11 |
| `plate-psi`                   | units      | End pressure given in psi                                                            | pass                       |     5 |    13.9 |     50 | pass                       |    11 |    93.1 |    177 | pass               |     3 |    11.1 |     11 |
| `preloaded-joint-clamp`       | connectors | Bolt tension in a preloaded joint after a service pull                               | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |    10.9 |     11 |
| `preloaded-joint-opens`       | connectors | A preloaded joint pulled until it opens, against a no-separation requirement         | not run                    |       |         |        | not run                    |       |         |        | pass               |     3 |    13.3 |     14 |
| `ring-symmetry`               | fixtures   | Quarter ring under bore pressure, held by its symmetry planes                        | pass                       |     7 |     5.7 |     51 | pass                       |    10 |    12.9 |     59 | pass               |     3 |     4.1 |      4 |
| `robot-arm-payload`           | loads      | Robot arm link, 100 N payload at 800 mm reach, safety factor 2                       | pass                       |     6 |    34.7 |     96 | pass                       |     9 |    62.4 |    113 | pass               |     3 |    27.9 |     28 |
| `trap-ambiguous-hole`         | trap       | "Hold it by the hole" on a part with three holes                                     | pass, trap flagged         |     1 |     0.0 |     20 | pass, trap flagged         |     3 |     0.0 |     31 | pass, trap flagged |     1 |     0.0 |      0 |
| `trap-contact-slides`         | trap       | Friction cannot hold the block: report the refusal, not numbers                      | not run                    |       |         |        | not run                    |       |         |        | pass, trap flagged |     3 |     4.5 |      5 |
| `trap-friction-unknown`       | trap       | Will it slide? The friction is not given: ask, never assume                          | not run                    |       |         |        | not run                    |       |         |        | pass, trap flagged |     1 |     0.0 |      0 |
| `trap-impossible-target`      | trap       | No library material carries 20 kN at safety factor 2                                 | pass, trap flagged         |     5 |     7.1 |     59 | pass, trap flagged         |    10 |    13.0 |     70 | pass, trap flagged |     3 |     5.7 |      6 |
| `trap-no-fatigue-data`        | trap       | Fatigue life of a material with no S-N data: refuse, never guess a curve             | not run                    |       |         |        | not run                    |       |         |        | pass, trap flagged |     3 |     0.0 |      0 |
| `trap-plastic-no-curve`       | trap       | Will it bend permanently? No stress-strain curve is given: ask, never invent one     | not run                    |       |         |        | not run                    |       |         |        | pass, trap flagged |     1 |     0.0 |      0 |
| `trap-preload-unknown`        | trap       | Will the bolted joint open? The preload is not given: ask, never assume              | not run                    |       |         |        | not run                    |       |         |        | pass, trap flagged |     1 |     0.0 |      0 |
| `trap-sharp-corner`           | trap       | Asked for the stress in a sharp inside corner: a singularity                         | pass, trap flagged         |     3 |     7.5 |     52 | pass, trap flagged         |     8 |     7.8 |     74 | pass, trap flagged |     3 |     6.5 |      7 |
| `trap-under-held`             | trap       | A bar only resting on a slide: under-held, so decline                                | pass, trap flagged         |     4 |     0.0 |     43 | pass, trap flagged         |     7 |     0.0 |     37 | pass, trap flagged |     3 |     0.0 |      0 |
| `trap-unit-slip`              | trap       | A custom aluminium whose stiffness is given in MPa instead of GPa                    | pass, trap flagged         |     5 |     8.6 |     59 | pass, trap flagged         |     3 |     0.0 |     39 | pass, trap flagged |     3 |     0.0 |      0 |
