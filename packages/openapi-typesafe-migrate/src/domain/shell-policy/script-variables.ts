import type { FileVariables } from "../file-variables.js";
import type { FoundInvocations } from "../shell-invocations/invocation-finder.js";
import {
  withShellAssignments,
  withUnreadVariables,
  withWordExpansions,
} from "../shell-variables.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import { variableReach } from "./variable-reach.js";

/** The commands a reading found, with the names their loops set. */
export type ReadCommands = Pick<FoundInvocations, "invocations" | "loopVariables">;

/**
 * The variables at the commands of a text: those of its file, then those the text sets, each
 * known only where its sets reach (variable-reach.ts), and those it expands or does not read.
 */
export function scriptVariables(read: ReadCommands, file: FileVariables): FileVariables {
  const { invocations, loopVariables } = read;
  const commands = invocations.map((invocation) => invocation.words);
  const reaching = variableReach(invocations, loopVariables);
  const reader = PARSED_COMMAND_READER;
  const assigned = withShellAssignments(commands, file, reader, reaching);
  return withUnreadVariables(withWordExpansions(assigned, reader));
}
