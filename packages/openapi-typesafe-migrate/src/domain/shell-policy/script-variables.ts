import type { FileVariables } from "../file-variables.js";
import type { FoundInvocations } from "../shell-invocations/invocation-finder.js";
import {
  withShellAssignments,
  withUnreadVariables,
  withWordExpansions,
} from "../shell-variables.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import { SourcedValues, type SourceSite } from "./sourced-scripts.js";
import { variableReach } from "./variable-reach.js";

/** The commands a reading found, with the names their loops set. */
export type ReadCommands = Pick<FoundInvocations, "invocations" | "loopVariables" | "holeScopes">;

/**
 * The variables at the commands of a text: those of its file, then those the text and the files
 * it sources set, each known only where its sets reach (variable-reach.ts), and those it
 * expands or does not read. Without a site, no sourced file is read.
 */
export function scriptVariables(
  read: ReadCommands,
  file: FileVariables,
  site?: SourceSite,
): FileVariables {
  const commands = read.invocations.map((invocation) => invocation.words);
  const sourced = new SourcedValues(site, 0, read.invocations);
  const reaching = variableReach(read, sourced.eventsAt);
  const reader = PARSED_COMMAND_READER;
  const reach = { reaching, sourcedValues: sourced.values };
  const assigned = withShellAssignments(commands, file, reader, reach);
  return withUnreadVariables(withWordExpansions(assigned, reader));
}
