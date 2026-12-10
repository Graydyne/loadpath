import { type HumanOnlyCommandName, type LoadpathError, loadpathError } from "@loadpath/contracts"

/*
 * What an agent is told when it sends a command only a person may send (HUMAN_ONLY_COMMANDS).
 * One entry per such command: a new one does not compile until it says what to do instead.
 */

const REFUSALS: { readonly [K in HumanOnlyCommandName]: readonly [string, string] } = {
  "agents.pause": [
    "Only a person can pause or resume agents.",
    "Ask the user to pause or resume agents in the Loadpath app.",
  ],
  "standards.use": [
    "Only a person can choose which company standards apply.",
    "Ask the user to choose the standards file in the Loadpath app's settings.",
  ],
  "proposal.accept": [
    "Only a person can accept a proposal.",
    "Wait for the user's answer in the Loadpath app; study_apply with propose waits for it.",
  ],
  "proposal.reject": [
    "Only a person can reject a proposal.",
    "To withdraw it, propose something else or change the setup; either drops it.",
  ],
  "project.delete": [
    "Only a person can move a project to the Trash.",
    "Ask the user to delete it from the projects list in the Loadpath app.",
  ],
}

export const notForAgents = (cmd: HumanOnlyCommandName): LoadpathError => {
  const [message, fix] = REFUSALS[cmd]
  return loadpathError("InvalidCommand", message, fix)
}
