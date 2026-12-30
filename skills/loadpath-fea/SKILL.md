---
name: loadpath-fea
description: Sets up, runs and reports structural analyses of STEP parts with Loadpath's MCP tools, as static stress (safety factor, deflection), frequency (natural frequencies, mode shapes) or linear buckling studies. Use it whenever someone asks whether a part holds or breaks, how much it bends, its safety factor or weakest spot, how to make it lighter at a target safety factor, its natural or resonant frequencies or whether it will vibrate at a motor speed, whether a column, strut or thin wall buckles, which material meets a strength or weight need, or how to hold and load a STEP file, including 3D-printed parts and bolted brackets. It also covers connecting Loadpath to the agent.
compatibility: macOS on Apple silicon with the Loadpath app, which bundles CalculiX, Gmsh and the `loadpath` command; Loadpath › Install Command Line Tool puts that command on PATH, and `loadpath mcp` is the MCP server.
---

# Loadpath FEA

Loadpath answers "does this part hold, by how much, and how sure are we". Treat its verdict and
quality block as the authority.

- Never report a number without its quality status.
- Never invent a load, support or material the user did not give: ask, or state the assumption.
- When a request needs something Loadpath cannot model, say it is not supported; never
  approximate it with something else.

## Connect

1. If tools such as `geometry_import` and `study_run` are available (the client may prefix them
   with the server's name), Loadpath is connected: read its server instructions and go on.
2. If not, the server is not registered. The user opens the Loadpath app, clicks Connect an agent
   in its title bar, presses Connect next to their assistant (Claude Desktop, Claude Code, Cursor,
   Codex or Gemini CLI) and restarts it; no terminal is needed. From a terminal instead:
   `loadpath mcp setup <claude-desktop|claude|cursor|codex|gemini>` (after Loadpath › Install
   Command Line Tool; from a source checkout, `node apps/cli/bin/loadpath.js mcp setup ...`; add
   `--dry-run` to see the change first). The MCP connection is the way to work with a person:
   it opens the Loadpath app if need be and works there, where the user watches. When a reply says
   the session works without the app, tell the user. `--headless` is for CI and batch work only.
3. Read `skill_reference` (or [references/playbook.md](references/playbook.md), the same text)
   once at the start of a task: selectors, units, supports and worked examples.

## What Loadpath can't do yet

Each of these is "not supported": never stand something else in for it (contact modelled as
bonded, a bolt preload as a pressure, a heat load as a force).

- Studies: static, frequency and buckling only. No thermal, thermal stress, fatigue, transient or
  dynamic response (harmonic, random vibration, drop), and nothing nonlinear: no plasticity, no
  large deflection.
- Parts: solids of linear isotropic materials. Between bodies, static studies take bonded, free
  and frictionless or Coulomb contact (`contact.set`), and springs, rigid links and metric bolts
  with an optional preload force (`connector.add`); no welds, shells, beams or orthotropic
  material (printed parts are treated as isotropic). A friction coefficient and a bolt preload
  decide whether a joint slips or opens: take them from the person, never guess one, and ask when
  they are missing (`study_check` warns `FrictionNotGiven` and `PreloadNotGiven`). A preload is a
  force, not a torque. To fail a joint that opens, set `noSeparation: true` with `study.set`.
- Loads and supports: no torque, prescribed displacement, spin (centrifugal) or temperature load,
  and no support that holds only some directions.
- Frequency has no excitation criterion: compare the modes with the speed yourself or set `avoid`
  bands. Neither frequency nor buckling draws mode shapes, and buckling applies no knockdown.
- In the app a person makes a frequency or buckling study only with Copy study…, and sets its
  criteria through you. The app runs on macOS with Apple silicon only.

## Set up a study

1. `geometry_import {"path": "part.step"}`. Read the reply: holes and bosses with diameter, axis
   and position, and the outermost planar faces (`face.top`, `face.+X`, ...).
2. Find the faces the user means. `face.top` is the highest planar face of the whole part, not
   always "the top" a person means. Names first (`hole1`, `face.top`); otherwise a query such as
   `{"query": {"kind": "plane", "normal": "+Z", "near": [x, y, z], "count": 1}}` (the playbook's
   Targets section has the rest). `geometry_query` shows what a selector picks before you use it.
3. One `study_apply` with the whole setup: `selection.name` for faces you reuse, then
   `material.assign`, `support.add`, `load.add` and `study.set` with the user's criteria
   (`targetSafetyFactor`, `maxDisplacement`). Check the place words every target resolved to
   ("the top of the -Y wall") against the request: a load on the wrong face still runs and can
   pass. A load that
   comes through a bolt or pin is a `bearing` load on its hole, not a `force`. A material named
   loosely ("a stainless with a yield over 500 MPa") comes from `material_search`: say which id
   you picked.
   For natural frequencies or buckling, `study.set` takes the analysis type:
   `{"analysis": {"type": "modal", "modes": 6}}` (supports only; loads are ignored) or
   `{"analysis": {"type": "buckling"}}` (needs the loads). Set `minFrequency`, `avoid` or
   `minLoadFactor` only from what the user said; a motor speed is a band to `avoid` around it.
   When you built the setup from a person's request and they watch in the app, send it with
   `"propose": true`: they see it on the model and accept or reject it, and the call waits for
   the answer. Say in the chat, as you send it, that it is waiting for them in Loadpath. A rejection carries their reason: fix that and propose again. Don't propose every
   edit: a change they asked for in so many words, a fix after `study_check`, or a headless
   session applies directly.
4. Before `study_run`, `study_check` with `expect`: the user's facts typed from their words, not
   from the setup you built: `{"loads": [{"kind": "force", "value": "1 kN", "direction": "+Y",
"on": "hole2"}], "held": [{"on": "hole1"}, {"on": "hole3"}], "material": "al-6061-t6",
"targetSafetyFactor": 2}`. Leave out what they did not say. Each mismatch (wrong hole, sign
   flipped, N for kN, wrong material, held faces swapped, pressure for force, a missing load) is
   an error with its fix; fix and check again. Read the setup in words it returns against the
   request as well.

## Report

Lead with the verdict and the quality badge, then the numbers with units and where they are
(place words such as "the top of the base", never face ids). A frequency study has no safety
factor: give the first elastic frequency and the mass it captured. A buckling factor is for a
perfect part with no knockdown: say real parts buckle earlier. Explain any warning: a singular
stress at a rigid support or sharp corner is left out of the peak on purpose; printed plastics are
weaker across layers than the result assumes. Offer `report_export` for a shareable report.

## Change and compare

- Fix one wrong value with `item.update` in `study_apply`; `history_undo` reverts whole changes.
  `item.update` and `study_sweep` take item ids (`load-1`), which `study_snapshot` lists beside
  the names.
- For a load or criterion sweep, `study_sweep` runs every value in one call.
- Without the MCP tools, the `loadpath` CLI runs the same commands from a JSON script
  (`loadpath run study.json --assert pass`), in the app and in a tab of its own; leave out
  `--headless` unless it is CI or batch work. Captured output is one JSON document, whose `ranIn`
  says where it ran; add `--human` only to show a person the text.
- Geometry changes come from the CAD tool: re-export the STEP to the same path and call
  `geometry_import` again; supports and loads re-match, and the reply says what moved or was lost.
