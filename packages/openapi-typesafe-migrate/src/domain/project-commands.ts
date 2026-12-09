import type { CommandText } from "./file-command-texts.js";
import { ownParsedCommands, PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellWord } from "./shell-word-parts.js";

/**
 * The commands of the project's files that may run make or a package.json script, each read by
 * the shared command reader from the shell texts of its file (file-command-texts.ts, the command
 * strings of a CI or Compose file, the scripts of a manifest, a shell script), with its file,
 * its line, and the folder it runs in (ADR-048, eighteenth review).
 */

/** A command of a project file. */
export interface ProjectCommand {
  readonly path: string;
  readonly line: number;
  /** The project folder it starts in (`""` for the root); undefined after a `cd` before it. */
  readonly folder: string | undefined;
  /** Its words after quote removal; an expansion keeps its `$`. */
  readonly values: readonly string[];
  /** The package.json script it is a command of, for a manifest's command. */
  readonly script?: string | undefined;
  /** Whether it is the last command of its text: a runner appends its words to it. */
  readonly isLast: boolean;
}

/** A shell text of a file, with where its commands start running. */
export interface PlacedCommandText extends CommandText {
  readonly folder: string | undefined;
  readonly script?: string | undefined;
}

const NEWLINE = "\n";
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const PATH_SEPARATOR = "/";
/** The builtins that change the folder of the commands after them. */
const FOLDER_CHANGES: ReadonlySet<string> = new Set(["cd", "pushd", "popd"]);

/** The line starts of a text, for the line of an offset. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf(NEWLINE); at >= 0; at = text.indexOf(NEWLINE, at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/** The 1-based line of an offset, by binary search over the line starts. */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] as number) <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low + 1;
}

/** The program name of a command's values, without its folder. */
export const programName = (values: readonly string[]): string =>
  (values.find((value) => !ASSIGNMENT_RE.test(value)) ?? "").split(PATH_SEPARATOR).at(-1) ?? "";

/** The commands of the shell texts of one file. */
export function fileCommands(
  path: string,
  fileText: string,
  texts: readonly PlacedCommandText[],
): ProjectCommand[] {
  const starts = lineStarts(fileText);
  return texts.flatMap(({ offset, text, folder, script }) => {
    const commands = PARSED_COMMAND_READER.commands(text).filter((words) => words.length > 0);
    const lastStart = (ownParsedCommands(text).at(-1)?.[0] as ShellWord | undefined)?.start;
    const firstLine = lineOf(starts, offset);
    const textStarts = lineStarts(text);
    let at = folder;
    return commands.map((words) => {
      const values = words.map((word) => word.value);
      const start = (words[0] as ShellWord).start;
      const line = firstLine + lineOf(textStarts, start) - 1;
      const isLast = start === lastStart;
      const command = { path, line, folder: at, values, script, isLast };
      at = FOLDER_CHANGES.has(programName(values)) ? undefined : at;
      return command;
    });
  });
}
