import { type FileVariables, NO_VARIABLES } from "../file-variables.js";
import { argumentAssignments, shellAssignments } from "../shell-assignments.js";
import type { FoundInvocations } from "../shell-invocations/invocation-finder.js";
import {
  withShellAssignments,
  withUnreadVariables,
  withWordExpansions,
} from "../shell-variables.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { withFilledWords } from "./filled-words.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import type { SetClassOf } from "./reach-witnesses.js";
import { pathContext } from "./search-path.js";
import { type PriorShell, SourcedValues, type SourceSite } from "./shell-effects.js";
import { changesFolder } from "./source-paths.js";
import { valueClasses } from "./value-classes.js";
import { variableReach } from "./variable-reach.js";

/** The commands a reading found, with the names their loops set. */
export type ReadCommands = Pick<FoundInvocations, "invocations" | "loopVariables" | "holeScopes">;

/** What runs in a text's shell besides its own commands: the files it sources, earlier texts. */
export interface ShellSurroundings {
  readonly site?: SourceSite | undefined;
  readonly prior?: PriorShell | undefined;
}

/**
 * The variables at the commands of a text: those of its file, then those the text, the files
 * it sources and the earlier texts of its shell set, each known only where its sets reach
 * (variable-reach.ts), and those it expands or does not read. Without a site, no sourced file
 * is read.
 */
export function scriptVariables(
  read: ReadCommands,
  file: FileVariables,
  surroundings: ShellSurroundings = {},
): FileVariables {
  const commands = read.invocations.map((invocation) => invocation.words);
  const { site, prior } = surroundings;
  const sourced = new SourcedValues(site, 0, read.invocations, prior);
  const reaching = variableReach(read, sourced, setClasses(read, commands, sourced, site));
  const reader = PARSED_COMMAND_READER;
  const reach = { reaching, sourcedValues: sourced.values };
  const assigned = withShellAssignments(commands, file, reader, reach);
  return withUnreadVariables(withWordExpansions(assigned, reader));
}

/**
 * The classes of a text's set values (value-classes.ts), by which a use that many sets reach
 * reads witnesses only. A text that changes its folder reads its PATH folders from where each
 * use runs, so its sets are read whole.
 */
function setClasses(
  read: ReadCommands,
  commands: readonly ShellCommand[],
  sourced: SourcedValues,
  site: SourceSite | undefined,
): SetClassOf | undefined {
  if (read.invocations.some(changesFolder)) {
    return undefined;
  }
  const values = new Map<number, string>();
  const assignments = [
    ...commands.flatMap(shellAssignments),
    ...commands.flatMap(argumentAssignments),
  ];
  for (const { word, value } of assignments) {
    values.set(word.start, value);
  }
  const valueAt = (offset: number) => values.get(offset) ?? sourced.values.get(offset);
  return valueClasses(valueAt, pathContext({ sourced: site }).site);
}

/** What a text's variables are read with: its file's, its tool's holes, its shell's start. */
export interface TextVariablesContext {
  readonly variables?: FileVariables;
  readonly filled?: FileVariables | undefined;
  readonly holes?: readonly Span[];
  readonly sourced?: SourceSite;
  readonly prior?: PriorShell;
}

/** The variables at a text's commands: its shell's, and those its tool fills its holes with. */
export function textVariables(read: ReadCommands, context: TextVariablesContext): FileVariables {
  const surroundings = { site: context.sourced, prior: context.prior };
  const shell = scriptVariables(read, context.variables ?? NO_VARIABLES, surroundings);
  const { filled, holes = [] } = context;
  return filled === undefined ? shell : withFilledWords(shell, withUnreadVariables(filled), holes);
}
