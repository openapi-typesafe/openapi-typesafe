import { commandRoles } from "../command-roles.js";
import {
  type Destination,
  fileCopy,
  fileKey,
  functionKey,
  OUTPUT,
  outputDestination,
  through,
} from "./data-destinations.js";
import type { DataFlow } from "./data-flow.js";
import type { DataUses } from "./data-safety.js";
import { catFiles } from "./data-sinks.js";
import { heredocsOf, type PipedCommand } from "./heredoc-script-texts.js";
import { argumentText, textSpan, type WritingCommand, type Written } from "./producer-texts.js";
import type { ScriptText } from "./script-text.js";
import { programName } from "./second-shells.js";
import { consumerOf, heredocWritten, isHeredocCat, writtenBy } from "./written-texts.js";

/**
 * The safe fallback of the second-shell model (ADR-048): data that a pipeline writes and where
 * it goes. The precise model reads text that reaches a known shell; every other text that
 * `echo`, `printf`, or a here-document of `cat` or `tee` writes is data. Data that goes to a
 * program the tool does not know (`xargs sh -c`, a function, `mapfile`), to a shell past a
 * filter, to a descriptor or a process substitution, may run now. Data written to a file or by
 * a function's body may run later, when a command runs that file or that function's output
 * (data-flow.ts). Text that a program drops, or that goes to the terminal or a file that no
 * command runs, is no such data.
 */

/** What a reading knows of where a pipeline is. */
export interface FlowContext {
  readonly isXpgEcho: boolean;
  /** The function whose body is read: the output of its commands is that function's output. */
  readonly functionName: string | undefined;
  /** Where the commands of the Source are kept as uses of data; none for derived scripts. */
  readonly uses?: DataUses | undefined;
  /** Whether the script's output reaches the terminal: not piped, nor in a substitution. */
  readonly isTop?: boolean | undefined;
}

const ECHO = "echo";
const PRINTF = "printf";
const TEE = "tee";
const OPTION_RE = /^-./;
const FUNCTION_NAME_RE = /^[\w.:-]+$/;

/** The data that a command of a pipe writes: modelled, else its words joined; a heredoc's text. */
function producedData(script: ScriptText, piped: PipedCommand, isXpgEcho: boolean): Written[] {
  const { command, words } = piped;
  if (command.kind !== "simple" || words === undefined) {
    return [];
  }
  const program = commandRoles(words).program;
  const name = program === undefined ? undefined : words[program]?.value;
  if (program === undefined || (name !== ECHO && name !== PRINTF)) {
    return isHeredocCat(piped) || isHeredocTee(piped) ? heredocWritten(script, piped) : [];
  }
  const writing: WritingCommand = { script, span: command.span, lexed: command.words, words };
  const exact = writtenBy(script, piped, isXpgEcho);
  return exact.every((text) => text.kind === "text") ? exact : argumentText(writing, program);
}

/** Whether a command is `tee` with here-documents, which writes them to its files too. */
const isHeredocTee = (piped: PipedCommand): boolean =>
  piped.words !== undefined &&
  programName(piped.words)?.name === TEE &&
  heredocsOf(piped.command).length > 0;

/** The files a `tee` writes. */
function teeFiles(piped: PipedCommand | undefined): string[] {
  const words = piped?.words;
  const program = words === undefined ? undefined : programName(words);
  if (words === undefined || program?.name !== TEE) {
    return [];
  }
  return words
    .slice(program.index + 1)
    .map((word) => word.value)
    .filter((word) => !OPTION_RE.test(word));
}

/** Where the output of each command of a pipe goes: one pass from the last command back. */
function destinations(
  script: ScriptText,
  commands: readonly PipedCommand[],
  end: Destination,
): Destination[] {
  const found: Destination[] = new Array(commands.length);
  let after = end;
  for (let index = commands.length - 1; index >= 0; index--) {
    const { command } = commands[index] as PipedCommand;
    const redirects = "redirects" in command ? command.redirects : [];
    found[index] = outputDestination(script.text, redirects) ?? after;
    after = through(consumerOf(commands[index]), found[index] as Destination);
  }
  return found;
}

/** The keys that a command reads and gives on: the files of `cat`, a function's output. */
function readKeys(piped: PipedCommand): string[] {
  const { words } = piped;
  const program = words === undefined ? undefined : commandRoles(words).program;
  const name = program === undefined ? undefined : words?.[program]?.value;
  if (words === undefined || name === undefined || piped.command.kind !== "simple") {
    return [];
  }
  const files = catFiles(words);
  if (files.length > 0) {
    return files.map(fileKey);
  }
  const copy = fileCopy(words);
  if (copy !== undefined) {
    return [fileKey(copy.from)];
  }
  return FUNCTION_NAME_RE.test(name) ? [functionKey(name)] : [];
}

/** Adds what one command of a pipe writes, or reads and gives on, to where it goes. */
function addCommandFlow(
  flow: DataFlow,
  piped: PipedCommand,
  context: { readonly script: ScriptText; readonly isXpgEcho: boolean; readonly to: Destination },
): Written[] {
  const { script, to } = context;
  const place = textSpan(script, piped.command.span);
  // A reader whose output goes nowhere that runs makes no key run (data-flow.ts).
  const copy = piped.words === undefined ? undefined : fileCopy(piped.words);
  const destination = copy === undefined ? to : { kind: "key" as const, key: fileKey(copy.to) };
  flow.readers.push(...readKeys(piped).map((key) => ({ key, destination, place })));
  const texts = producedData(script, piped, context.isXpgEcho);
  if (texts.length === 0) {
    return [];
  }
  if (isHeredocTee(piped)) {
    flow.keyed.push(...teeFiles(piped).map((file) => ({ key: fileKey(file), texts })));
  }
  if (to.kind === "key") {
    flow.keyed.push({ key: to.key, texts });
  }
  return to.kind === "run" ? texts : [];
}

/** Keeps a simple command of the Source as a use of data, with where its output goes. */
function addSite(piped: PipedCommand, to: Destination, context: FlowContext): void {
  const { command, words } = piped;
  if (context.uses !== undefined && command.kind === "simple" && words !== undefined) {
    const isTop = context.isTop === true;
    context.uses.sites.push({ words, redirects: command.redirects, to, isTop });
  }
}

/** The here-documents of a command that may run them, as data. */
function heredocData(script: ScriptText, piped: PipedCommand): Written[] {
  const isOwn =
    heredocsOf(piped.command).length > 0 && !isHeredocCat(piped) && !isHeredocTee(piped);
  return isOwn && consumerOf(piped) === "unknown" ? heredocWritten(script, piped) : [];
}

/**
 * The data of a pipeline that may run now, decided as steps only; what may run later is added
 * to `flow`, keyed by where it goes.
 */
export function pipelineData(
  script: ScriptText,
  commands: readonly PipedCommand[],
  context: FlowContext & { readonly flow: DataFlow },
): Written[] {
  const { functionName, flow, isXpgEcho } = context;
  const end =
    functionName === undefined
      ? OUTPUT
      : ({ kind: "key", key: functionKey(functionName) } as const);
  const found = destinations(script, commands, end);
  return commands.flatMap((piped, index) => {
    const to = found[index] as Destination;
    addSite(piped, to, context);
    const data = addCommandFlow(flow, piped, { script, isXpgEcho, to });
    const tee = teeFiles(commands[index + 1]);
    const written = tee.length > 0 ? producedData(script, piped, isXpgEcho) : [];
    flow.keyed.push(...tee.map((file) => ({ key: fileKey(file), texts: written })));
    return [...heredocData(script, piped), ...data];
  });
}
