import { type FileVariables, NO_VARIABLES } from "../file-variables.js";
import { ownReference, withOutside } from "../reached-variables.js";
import { argumentAssignments, shellAssignments } from "../shell-assignments.js";
import type { FoundInvocations } from "../shell-invocations/invocation-finder.js";
import {
  FIELD_SEPARATOR,
  withShellAssignments,
  withUnreadVariables,
  withWordExpansions,
} from "../shell-variables.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import type { VariableProgram } from "../variable-programs.js";
import { withFilledWords } from "./filled-words.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import type { SetClassOf } from "./reach-witnesses.js";
import { pathContext } from "./search-path.js";
import { type PriorShell, SourcedValues, type SourceSite } from "./shell-effects.js";
import { changesFolder } from "./source-paths.js";
import { valueClasses } from "./value-classes.js";
import { variableReach } from "./variable-reach.js";

const GENERATOR_OR_OTHER: VariableProgram = "generator-or-other";

/** The commands a reading found, with the names their loops set. */
export type ReadCommands = Pick<
  FoundInvocations,
  "invocations" | "loopVariables" | "holeScopes" | "fedScripts"
>;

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
  const sourced = new SourcedValues(site, read.invocations, prior);
  const reaching = variableReach(read, sourced, setClasses(read, commands, sourced, site));
  const reader = PARSED_COMMAND_READER;
  // Read after variableReach: its events make the effects of the sourced and earlier texts.
  const isSplitOutside = sourced.leavesValue(FIELD_SEPARATOR);
  const reach = { reaching, sourcedValues: sourced.values, isSplitOutside };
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
  readonly sourced?: SourceSite | undefined;
  readonly prior?: PriorShell;
}

/** The variables at a text's commands: its shell's, and those its tool fills its holes with. */
export function textVariables(read: ReadCommands, context: TextVariablesContext): FileVariables {
  const surroundings = { site: context.sourced, prior: context.prior };
  const file = context.variables ?? NO_VARIABLES;
  const shell = scriptVariables(read, file, surroundings);
  const started = context.prior === undefined ? shell : withStartWords(shell, file, context.prior);
  const { filled, holes = [] } = context;
  return filled === undefined
    ? started
    : withFilledWords(started, withUnreadVariables(filled), holes);
}

/**
 * The variables of a text with the words the CI tool fills before the shell runs
 * (`${{ env.FLAGS }}`) read as the shell starts: what the earlier steps wrote to `$GITHUB_ENV`
 * over the file's value, as `$FLAGS` reads them before the text sets it.
 */
function withStartWords(shell: FileVariables, file: FileVariables, prior: PriorShell) {
  // A program an earlier step may have changed is the generator or another program.
  const isChanged = (name: string) =>
    prior.names === undefined || prior.names.get(name) !== undefined;
  return {
    programAt: (word: ShellWord) => {
      const name = file.startNameAt?.(word);
      return name !== undefined && isChanged(name)
        ? { written: word.raw, program: GENERATOR_OR_OTHER }
        : shell.programAt(word);
    },
    referenceAt: (word: ShellWord) => {
      const name = file.startNameAt?.(word);
      return name === undefined ? shell.referenceAt(word) : startReference(word, name, prior);
    },
    holeAt: (word: ShellWord) => shell.holeAt?.(word),
    splitsAt: (word: ShellWord) => shell.splitsAt?.(word) === true,
    givesList: (word: ShellWord) => shell.givesList?.(word) === true,
    singleValueAt: (word: ShellWord) =>
      file.startNameAt?.(word) === undefined ? shell.singleValueAt?.(word) : undefined,
  } satisfies FileVariables;

  /** The value a name has as the shell starts: the earlier steps' over the file's. */
  function startReference(word: ShellWord, name: string, start: PriorShell) {
    const left = start.names?.get(name);
    if (start.names !== undefined && left === undefined) {
      return shell.referenceAt(word);
    }
    const own = ownReference(word.raw, left?.values, PARSED_COMMAND_READER);
    const isOnly = left?.isWhole === true && start.isSure !== false;
    return isOnly || own.open !== undefined ? own : withOutside(own, shell.referenceAt(word));
  }
}
