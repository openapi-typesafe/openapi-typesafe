import { commandRoles } from "../command-roles.js";
import { isRunnableOutput, redirectsOutput } from "./data-sinks.js";
import { heredocsOf, type PipedCommand } from "./heredoc-script-texts.js";
import { argumentText, type WritingCommand, type Written } from "./producer-texts.js";
import type { ScriptText } from "./script-text.js";
import { consumerOf, heredocWritten, isHeredocCat, writtenBy } from "./written-texts.js";

/**
 * The safe fallback of the second-shell model (ADR-048): data that a pipeline gives to a
 * program that may run it. The precise model reads text that reaches a known shell; every other
 * text that `echo`, `printf` or a here-document writes is data, and when it goes to a program
 * the tool does not know (`xargs sh -c`, a function, `mapfile`), to a file that the text names
 * again, to a descriptor or a process substitution, or out of a function, it is read as a
 * script whose generator commands get steps. Text that a known shell reads, that a program
 * drops (`pbcopy`, `grep -q`), or that goes to the terminal or a plain file, is no such data.
 */

/** Where a reading's output goes when nothing redirects it. */
export interface OutputPlace {
  /** Whether the output is data that may run: the output of a function's body. */
  readonly isData: boolean;
}

const ECHO = "echo";
const PRINTF = "printf";

/** The data that a command of a pipe writes, or that it reads from its here-documents. */
function producedData(script: ScriptText, piped: PipedCommand, isXpgEcho: boolean): Written[] {
  const { command, words } = piped;
  if (command.kind !== "simple" || words === undefined) {
    return [];
  }
  const program = commandRoles(words).program;
  const name = program === undefined ? undefined : words[program]?.value;
  if (program === undefined || (name !== ECHO && name !== PRINTF)) {
    return isHeredocCat(piped) ? heredocWritten(script, piped) : [];
  }
  const writing: WritingCommand = { script, span: command.span, lexed: command.words, words };
  const exact = writtenBy(script, piped, isXpgEcho);
  return exact.every((text) => text.kind === "text") ? exact : argumentText(writing, program);
}

/** Whether the output of a pipeline's last command may run. */
function isRunnableEnd(script: ScriptText, last: PipedCommand, place: OutputPlace): boolean {
  const { command } = last;
  const redirects = "redirects" in command ? command.redirects : [];
  if (redirectsOutput(redirects)) {
    return isRunnableOutput(script.text, redirects);
  }
  return place.isData;
}

/**
 * Whether data written by the command at `index` of a pipe reaches a program that may run it:
 * one the tool does not know, or a shell past a filter, whose text the precise layer leaves
 * unread (`echo 'npx o''penapi-typescript' | sed … | sh`).
 */
function mayRun(
  script: ScriptText,
  commands: readonly PipedCommand[],
  index: number,
  place: OutputPlace,
): boolean {
  let isFiltered = false;
  for (let at = index + 1; at < commands.length; at++) {
    const kind = consumerOf(commands[at]);
    if (kind === "unknown" || (kind === "shell" && isFiltered)) {
      return true;
    }
    if (kind === "shell" || kind === "drop") {
      return false;
    }
    isFiltered ||= kind === "filter";
  }
  return isRunnableEnd(script, commands.at(-1) as PipedCommand, place);
}

/** The here-documents of a command that may run them, as data. */
function heredocData(script: ScriptText, piped: PipedCommand): Written[] {
  const isOwn = heredocsOf(piped.command).length > 0 && !isHeredocCat(piped);
  return isOwn && consumerOf(piped) === "unknown" ? heredocWritten(script, piped) : [];
}

/** The data of a pipeline that may run: modelled or joined text, decided as steps only. */
export function pipelineData(
  script: ScriptText,
  commands: readonly PipedCommand[],
  context: { readonly isXpgEcho: boolean; readonly place: OutputPlace },
): Written[] {
  return commands.flatMap((piped, index) => [
    ...heredocData(script, piped),
    ...(mayRun(script, commands, index, context.place)
      ? producedData(script, piped, context.isXpgEcho)
      : []),
  ]);
}
