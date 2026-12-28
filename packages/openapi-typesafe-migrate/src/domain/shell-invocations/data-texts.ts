import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import {
  type Destination,
  fileCopy,
  fileKey,
  functionErrorKey,
  functionKey,
  OUTPUT,
  RUN,
  through,
} from "./data-destinations.js";
import type { DataFlow } from "./data-flow.js";
import type { DataUses } from "./data-safety.js";
import { catFiles } from "./data-sinks.js";
import { type Descriptors, eitherTable, redirected } from "./descriptors.js";
import { heredocsOf, type PipedCommand, writesInput } from "./heredoc-script-texts.js";
import { argumentText, textSpan, type WritingCommand, type Written } from "./producer-texts.js";
import { placeOf, type ScriptText } from "./script-text.js";
import { programName } from "./second-shells.js";
import {
  consumerOf,
  heredocWritten,
  hereStringWritten,
  inputWritten,
  writtenBy,
} from "./written-texts.js";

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
  /** Where the output of the commands goes, when a compound's redirect says (`{ …; } > F`). */
  readonly output?: Destination | undefined;
  /** Where the error of the commands goes, when a redirect around them says (`{ …; } 2>&1`). */
  readonly errors?: Destination | undefined;
  /** Whether the commands are in a branch, a loop or a group, which may run them or not. */
  readonly isConditional?: boolean | undefined;
  /** Whether the commands are the word of a parameter expansion, which runs nothing there. */
  readonly isWordText?: boolean | undefined;
}

const ECHO = "echo";
const PRINTF = "printf";
const TEE = "tee";
const EXEC = "exec";
const OPTION_RE = /^-./;
const PROCESS_RE = /^[<>]\(/;
const FUNCTION_NAME_RE = /^[\w.:-]+$/;
/** Where output goes after an `exec` the tool does not follow: anywhere, so it may run. */
const ANYWHERE: Descriptors = { out: RUN, err: RUN };

/**
 * The data that a command of a pipe writes: modelled, else its words joined; a heredoc's text,
 * and for a filter (`sed … <<EOF`, `cat -n <<EOF`) the input it changes, so a shell after it
 * gives a step.
 */
function producedData(script: ScriptText, piped: PipedCommand, isXpgEcho: boolean): Written[] {
  const { command, words } = piped;
  if (command.kind !== "simple" || words === undefined) {
    return [];
  }
  const program = commandRoles(words).program;
  const name = program === undefined ? undefined : words[program]?.value;
  if (program === undefined || (name !== ECHO && name !== PRINTF)) {
    const isInput = consumerOf(piped) === "filter" || writesInput(piped);
    return isInput ? inputWritten(script, piped) : [];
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

/** The file words of a `tee`: a process substitution among them (`>(sh)`) runs what it gets. */
function teeWords(piped: PipedCommand | undefined): ShellCommand {
  const words = piped?.words;
  const program = words === undefined ? undefined : programName(words);
  if (words === undefined || program?.name !== TEE) {
    return [];
  }
  return words.slice(program.index + 1).filter((word) => !OPTION_RE.test(word.value));
}

/** The files a `tee` writes. */
const teeFiles = (piped: PipedCommand | undefined): string[] =>
  teeWords(piped)
    .filter((word) => !PROCESS_RE.test(word.raw))
    .map((word) => word.value);

/** Whether a `tee` writes to a process substitution, whose command gets the text. */
const teeRuns = (piped: PipedCommand | undefined): boolean =>
  teeWords(piped).some((word) => PROCESS_RE.test(word.raw));

/**
 * Where the output and the error of each command of a pipe go: one pass from the last command
 * back. The pipe takes each command's output; its error goes where the pipeline's goes, or,
 * after `|&`, to the pipe too, once the command's own redirections are done (bash's order).
 */
export function pipeDestinations(
  script: ScriptText,
  commands: readonly PipedCommand[],
  end: Descriptors,
  errorPipes: readonly boolean[] = [],
): Descriptors[] {
  const found: Descriptors[] = new Array(commands.length);
  let after = end.out;
  for (let index = commands.length - 1; index >= 0; index--) {
    const { command } = commands[index] as PipedCommand;
    const redirects = "redirects" in command ? command.redirects : [];
    const own = redirected(script.text, redirects, { out: after, err: end.err });
    const table = errorPipes[index] === true ? { ...own, err: own.out } : own;
    found[index] = table;
    after = through(consumerOf(commands[index]), table.out);
  }
  return found;
}

/**
 * Where the text of a key that a command reads goes: the copy of `cp F G` to `G`; what a
 * function writes to its error to the call's error; else the output.
 */
function readerDestination(piped: PipedCommand, table: Descriptors, key: string): Destination {
  const copy = piped.words === undefined ? undefined : fileCopy(piped.words);
  if (copy !== undefined) {
    return { kind: "key", key: fileKey(copy.to) };
  }
  return key.startsWith(FUNCTION_ERROR) ? table.err : table.out;
}

const FUNCTION_ERROR = functionErrorKey("");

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
  return FUNCTION_NAME_RE.test(name) ? [functionKey(name), functionErrorKey(name)] : [];
}

/** Where one command of a pipe is: where what it writes goes, and its descriptors. */
interface CommandContext {
  readonly script: ScriptText;
  readonly isXpgEcho: boolean;
  readonly to: Destination;
  readonly table: Descriptors;
  /** The next command of the pipe, in the Source, where the output runs (DataReader). */
  readonly runner?: Span | undefined;
}

/** Adds what one command of a pipe writes, or reads and gives on, to where it goes. */
function addCommandFlow(flow: DataFlow, piped: PipedCommand, context: CommandContext): Written[] {
  const { script, to } = context;
  const place = textSpan(script, piped.command.span);
  // A reader whose output goes nowhere that runs makes no key run (data-flow.ts).
  const readers = readKeys(piped).map((key) => {
    const destination = readerDestination(piped, context.table, key);
    const runner = destination.kind === "shell" ? context.runner : undefined;
    return runner === undefined ? { key, destination, place } : { key, destination, place, runner };
  });
  appendAll(flow.readers, readers);
  const texts = producedData(script, piped, context.isXpgEcho);
  if (texts.length === 0) {
    return [];
  }
  if (isHeredocTee(piped)) {
    appendAll(
      flow.keyed,
      teeFiles(piped).map((file) => ({ key: fileKey(file), texts })),
    );
  }
  if (to.kind === "key") {
    flow.keyed.push({ key: to.key, texts });
  }
  return to.kind === "run" ? texts : [];
}

/** Keeps a simple command of the Source as a use of data, with where its output goes. */
function addSite(piped: PipedCommand, to: Destination, context: SiteContext): void {
  const { command, words } = piped;
  if (context.uses !== undefined && command.kind === "simple" && words !== undefined) {
    const isTop = context.isTop === true;
    const isWordText = context.isWordText === true;
    const { teeKeys } = context;
    context.uses.sites.push({
      words,
      redirects: command.redirects,
      to,
      teeKeys,
      isTop,
      isWordText,
    });
  }
}

/** Where a site is, and the files that a `tee` after it writes its output to. */
type SiteContext = FlowContext & { readonly teeKeys: readonly string[] };

/**
 * Where the output and the error of a pipeline go when nothing in it sends them elsewhere: the
 * redirects of a compound or a function's body around it (reading-flow.ts), else the script's.
 */
export function pipelineEnd(context: FlowContext & { readonly flow: DataFlow }): Descriptors {
  const script = context.flow.scriptDescriptors;
  const out = context.isTop === true ? script.out : OUTPUT;
  return { out: context.output ?? out, err: context.errors ?? script.err };
}

/**
 * Follows `exec` redirections: one of the script's own commands, alone in its pipeline, sends
 * the output and the error of the commands after it to its targets (`exec > gen.sh`,
 * `exec 2>&1`). One in a branch, a loop or a group may run or not, so the targets after it are
 * either the old or the new ones. One anywhere else (in a function, a pipe, a substitution) may
 * send them anywhere, so what follows is not proven safe: it may run.
 */
function setScriptOutput(
  script: ScriptText,
  commands: readonly PipedCommand[],
  context: FlowContext & { readonly flow: DataFlow },
): void {
  const { flow } = context;
  for (const { command, words } of commands) {
    const isExec = command.kind === "simple" && words?.length === 1 && words[0]?.value === EXEC;
    if (isExec && command.redirects.length > 0) {
      const isOwn = context.isTop === true && context.functionName === undefined;
      const old = flow.scriptDescriptors;
      const next = redirected(script.text, command.redirects, old);
      const isCertain = context.isConditional !== true;
      flow.scriptDescriptors =
        isOwn && commands.length === 1 ? (isCertain ? next : eitherTable(old, next)) : ANYWHERE;
    }
  }
}

/** The here-documents of a command that may run them, as data. */
function heredocData(script: ScriptText, piped: PipedCommand): Written[] {
  const isOwn = heredocsOf(piped.command).length > 0 && !writesInput(piped);
  return isOwn && consumerOf(piped) === "unknown" ? heredocWritten(script, piped) : [];
}

/**
 * The here-strings of a command that may run them (`read -r G <<< …`, `foo <<< …`), as data:
 * the word as the shell writes it, as a here-document is (`heredocData`). A shell runs its
 * here-string as a script (`hereStringScripts`).
 */
function hereStringData(script: ScriptText, piped: PipedCommand): Written[] {
  return consumerOf(piped) === "unknown" ? hereStringWritten(script, piped) : [];
}

/**
 * The data of a pipeline that may run now, decided as steps only; what may run later is added
 * to `flow`, keyed by where it goes.
 */
export function pipelineData(
  script: ScriptText,
  commands: readonly PipedCommand[],
  context: FlowContext & { readonly flow: DataFlow },
  errorPipes?: readonly boolean[],
): Written[] {
  const { flow, isXpgEcho } = context;
  const found = pipeDestinations(script, commands, pipelineEnd(context), errorPipes);
  setScriptOutput(script, commands, context);
  return commands.flatMap((piped, index) => {
    const table = found[index] as Descriptors;
    // The files of a `tee` are destinations of the writer before it, for every use of data.
    const teeKeys = teeFiles(commands[index + 1]).map(fileKey);
    const to = teeRuns(commands[index + 1]) ? RUN : table.out;
    addSite(piped, to, { ...context, teeKeys });
    const next = commands[index + 1]?.command.span;
    const runner = next === undefined ? undefined : placeOf(script, next);
    const data = addCommandFlow(flow, piped, { script, isXpgEcho, to, table, runner });
    const written = teeKeys.length > 0 ? producedData(script, piped, isXpgEcho) : [];
    appendAll(
      flow.keyed,
      teeKeys.map((key) => ({ key, texts: written })),
    );
    return [...heredocData(script, piped), ...hereStringData(script, piped), ...data];
  });
}
