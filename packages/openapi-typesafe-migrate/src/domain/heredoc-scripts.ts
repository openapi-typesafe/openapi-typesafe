import { simpleCommand } from "./compound-commands.js";
import type { HeredocBody } from "./here-documents.js";
import { SHELLS } from "./shell-scripts.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";

/** The commands of a text, the bodies of its here-documents, and the commands a pipe follows. */
export interface ReadCommands {
  readonly commands: readonly (readonly ShellWord[])[];
  readonly heredocs: readonly HeredocBody[];
  readonly pipes: ReadonlySet<number>;
}

/** Docker's `RUN <<EOF` runs the here-document, or gives it to the command after its options. */
const DOCKER_RUN = "RUN";
/** A command that writes the here-document it reads as it is, so a pipe gives it on. */
const PASS_THROUGH = "cat";
const PATH_SEPARATOR = "/";
const OPTION_PREFIX = "-";

const programName = (command: ShellCommand): string =>
  command[0]?.value.split(PATH_SEPARATOR).at(-1) ?? "";

const isOption = (word: ShellWord): boolean => word.value.startsWith(OPTION_PREFIX);

/** Whether a command is a shell with options only, which runs its input as a script. */
export const isScriptShell = (command: ShellCommand): boolean =>
  SHELLS.has(programName(command)) && command.slice(1).every(isOption);

/**
 * Whether a command runs the here-document it reads as a script: a shell with options only
 * (`bash -e <<EOF`), or `RUN` with options only or with such a shell after them (`RUN <<EOT
 * bash`). Any other command reads it as data (`cat`, `bash gen.sh`).
 */
export function readsScript(command: ShellCommand): boolean {
  if (programName(command) !== DOCKER_RUN) {
    return isScriptShell(command);
  }
  const after = command.slice(1);
  const shell = after.slice(after.findIndex((word) => !isOption(word)));
  return after.every(isOption) || isScriptShell(shell);
}

/** Whether a command writes its here-document unchanged, so the next command of a pipe reads it. */
export const passesThrough = (command: ShellCommand): boolean =>
  programName(command) === PASS_THROUGH && command.slice(1).every(isOption);

/**
 * The here-documents that the command at `index` runs as scripts: its own, when it reads them as
 * a script, and those of a `cat` whose output a pipe gives it, when it is a shell. Each is read
 * after the command that runs it, so the commands stay in the order of the text.
 */
export function scriptsRunBy(
  top: ReadCommands,
  index: number,
  command: ShellCommand,
): HeredocBody[] {
  const previous = index - 1;
  const isPipedScript =
    top.pipes.has(previous) &&
    isScriptShell(command) &&
    passesThrough(simpleCommand(top.commands[previous] ?? []));
  return top.heredocs.filter(
    (body) =>
      (body.command === index && readsScript(command)) ||
      (body.command === previous && isPipedScript),
  );
}
