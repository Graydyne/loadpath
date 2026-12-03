/*
 * MCP prompts: workflow starters a user can pick in their client. Each fills in a short task
 * that sends the agent through the playbook.
 */

export interface PromptArgument {
  readonly name: string
  readonly description: string
  readonly required: boolean
}

export interface PromptDef {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly arguments: readonly PromptArgument[]
  readonly text: (args: Readonly<Record<string, string>>) => string
}

const or = (value: string | undefined, fallback: string): string =>
  value === undefined || value.trim() === "" ? fallback : value.trim()

export const PROMPTS: readonly PromptDef[] = [
  {
    name: "check-part",
    title: "Check whether a part holds",
    description:
      "Import a STEP part, set it up from a description of how it is held and loaded, run it and report the verdict.",
    arguments: [
      { name: "part", description: "STEP file path", required: true },
      {
        name: "situation",
        description:
          'How it is held and loaded, in words, e.g. "bolted through the two base holes, 500 N down on the tab"',
        required: true,
      },
      {
        name: "material",
        description: 'Material, e.g. "aluminium 6061" or "PLA"',
        required: false,
      },
      {
        name: "target",
        description: 'What it must survive, e.g. "safety factor 2, deflection under 0.5 mm"',
        required: false,
      },
    ],
    text: (a) =>
      `Check whether this part holds, using the Loadpath tools.\nPart: ${or(a["part"], "(ask me for the STEP file)")}\nSituation: ${or(a["situation"], "(ask me)")}\nMaterial: ${or(a["material"], "(ask me if it matters)")}\nCriteria: ${or(a["target"], "a safety factor of 2 unless I say otherwise")}\n\nRead skill_reference first. Find the faces I describe with geometry_import and geometry_query and tell me which ones you chose. Apply the setup with study_apply, run it, and report the verdict, the safety factor and deflection with the quality status, and what any warning means.`,
  },
  {
    name: "lighten-part",
    title: "Make a part lighter within limits",
    description:
      "Iterate on a design (with SolidCraft) until it is as light as possible while it still passes.",
    arguments: [
      {
        name: "part",
        description: "STEP file path (re-exported from SolidCraft after each change)",
        required: true,
      },
      {
        name: "limits",
        description: 'e.g. "safety factor at least 2, deflection under 0.5 mm"',
        required: true,
      },
      {
        name: "parameters",
        description: "Design parameters you may change, e.g. thickness, fillet radius",
        required: false,
      },
    ],
    text: (a) =>
      `Make this part as light as possible while it still passes: ${or(a["limits"], "(ask me for the limits)")}.\nPart: ${or(a["part"], "(ask me)")}\nParameters to change: ${or(a["parameters"], "(ask me, or inspect the SolidCraft design)")}\n\nRead skill_reference (worked example 2). Set up and run the study once, then loop: change a parameter in SolidCraft, export STEP over the same file, geometry_import it again (check the re-match lines), study_run. Keep a table of variants with mass, safety factor, deflection and quality status, and recommend the lightest one that passes with a quality badge that is not red.`,
  },
]
