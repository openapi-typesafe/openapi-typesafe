import { commandRoles } from "../command-roles.js";
import { INPUT_REDIRECT } from "../shell-lexer/shell-syntax.js";
import type { ArrayListPart, SubstPart } from "../shell-lexer/word-parts.js";
import type { Command, Pipeline, Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import {
  type Destination,
  functionErrorKey,
  functionKey,
  RUN,
  through,
} from "./data-destinations.js";
import { type ConsumerKind, consumerKind, inputHoles } from "./data-sinks.js";
import { pipeDestinations, pipelineEnd } from "./data-texts.js";
import { type Descriptors, redirected } from "./descriptors.js";
import type { Found, Reading } from "./found-invocations.js";
import type { NestedScript } from "./nested-scripts.js";
import { bridgedWord } from "./script-text.js";
import { processParts } from "./second-shells.js";

/**
 * Where the commands that a reading visits send their output and their error (ADR-048, the
 * second-shell fallback), worked out before the commands are visited, so the commands inside a
 * compound, a function's body or a process substitution write where it sends them.
 */

/** Where a reading's pipelines are, for the data they write. */
export function flowContext(found: Found, reading: Reading) {
  const { functionName, output, errors, isConditional, isWordText } = reading;
  const isTop = reading.depth === 0 && reading.isPiped !== true;
  const { isXpgEcho, flow } = found;
  return { isXpgEcho, functionName, flow, isTop, output, errors, isConditional, isWordText };
}

const redirectsOf = (command: Command): readonly Redirect[] =>
  "redirects" in command ? command.redirects : [];

/** Whether a command has redirections. */
export const hasRedirects = (command: Command): boolean => redirectsOf(command).length > 0;

/** Where each command of a pipeline sends its output and error, and what its `<(…)` write. */
export interface PipelineTables {
  readonly tables: readonly Descriptors[];
  /** Where the text that a process substitution `<(…)` of each command writes goes. */
  readonly inputs: readonly Destination[];
}

/**
 * Where each command of a pipeline sends its output and its error, by the same pass back along
 * the pipe that its data is read with: the commands in a compound write there (`{ …; } > F`,
 * `{ …; } 2>&1 | sh`). A `<(…)` that a command reads gives its text on as the command gives
 * on its input (`cat <(…) | sh`): a known shell past it reads text the tool does not follow.
 */
export function pipelineTables(found: Found, reading: Reading, pipeline: Pipeline): PipelineTables {
  const { script } = reading;
  const { commands, errorPipes } = pipeline;
  const piped = commands.map((command) => ({
    command,
    words:
      command.kind === "simple"
        ? command.words.map((word) => bridgedWord(script, word))
        : undefined,
  }));
  const end = pipelineEnd(flowContext(found, reading));
  const tables = pipeDestinations(script, piped, end, errorPipes);
  const inputs = piped.map(({ words }, index) =>
    through(fileReader(words), (tables[index] as Descriptors).out),
  );
  return { tables, inputs };
}

/**
 * What a command does with a file it reads as an argument: what its program alone does with its
 * input (`cat` and `sort` give it on, `wc` drops it, `sh` runs it, another program may run it).
 */
function fileReader(words: ShellCommand | undefined): ConsumerKind {
  const program = words === undefined ? undefined : commandRoles(words).program;
  if (words === undefined || program === undefined) {
    return "unknown";
  }
  return consumerKind(words.slice(0, program + 1), false);
}

/**
 * The starts of the process substitutions `<(…)` that a simple command reads as files: whole
 * words (`cat <(…)`) and redirections of its input (`cat < <(…)`). One glued to other text
 * (`<(…)x`) names a file that is not there.
 */
export function processInputs(source: string, command: SimpleCommand): ReadonlySet<number> {
  const words = command.words.flatMap((word) => processParts(word.parts));
  const spans = [...words, ...inputHoles(command.redirects)];
  return new Set(
    spans.filter((span) => source[span.start] === INPUT_REDIRECT).map((span) => span.start),
  );
}

/** The reading of a script in a simple command's word: a file it reads keeps its destination. */
export const nestedReading = (
  reading: Reading,
  inputs: ReadonlySet<number>,
  nested: NestedScript,
): Reading =>
  nested.kind === "part" && inputs.has(nested.part.span.start)
    ? reading
    : { ...reading, processInput: undefined };

/**
 * Where a script in a word writes: into its substitution, never where its command's output goes,
 * whatever function or array holds the command; but a file that the command reads (`cat <(…)`)
 * gives what its commands write to the command.
 */
export function outsideOf(reading: Reading, part: SubstPart | ArrayListPart | undefined) {
  const isFile = part?.kind === "subst" && part.isProcess;
  const output = isFile ? reading.processInput : undefined;
  return { functionName: undefined, arrayName: undefined, output };
}

/**
 * The reading of a function's body: what it writes to its output and its error goes to the
 * function's keys, which its callers read, unless the body's redirects send it elsewhere
 * (`f() { …; } > F`). A coproc has no name to read: the script reads its output from a pipe
 * that the tool does not follow, so it may run.
 */
export function functionBody(reading: Reading, name: string | undefined, body: Command): Reading {
  if (name === undefined) {
    return { ...reading, functionName: undefined, output: RUN };
  }
  const own: Descriptors = {
    out: { kind: "key", key: functionKey(name) },
    err: { kind: "key", key: functionErrorKey(name) },
  };
  const table = redirected(reading.script.text, redirectsOf(body), own);
  return { ...reading, functionName: name, output: table.out, errors: table.err };
}
