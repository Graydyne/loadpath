/**
 * The rules every agent-facing text states word for word: the server instructions, the skill's
 * SKILL.md and its playbook. scripts/validate-skills.ts fails when one of them drops a rule.
 */
export const CORE_RULES = [
  "Never report a number without its quality status.",
  "Never invent a load, support or material the user did not give: ask, or state the assumption.",
  "When a request needs something Loadpath cannot model, say it is not supported; never approximate it with something else.",
] as const
