import type { CommandText } from "./file-command-texts.js";
import { projectPathFrom } from "./relative-references.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";
import { ownParsedCommands, PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { changesShellState } from "./shell-policy/shell-state-changes.js";
import { changesFolder } from "./shell-policy/source-paths.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";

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
  /**
   * For the last command of a script: whether words appended to the script's text end up as its
   * last words, not in a comment, a heredoc or after a syntax error (ADR-048, twentieth review).
   */
  readonly takesAppended?: boolean;
}

/** A word appended to a script's text, to read where a runner's appended words go. */
export const APPENDED_PROBE = "-it";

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
const CHANGE_FOLDER = "cd";
/** Text that may hold a folder change, before the commands are read for one. */
const FOLDER_CHANGE_TEXT_RE = /\b(?:cd|pushd|popd)\b/;
/** A `cd` target that is no plain relative path: an expansion, `-`, `~`, an absolute path. */
const NOT_PLAIN_FOLDER_RE = /[$`~*?[]|^-|^\//;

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

/** The starts of the `cd` commands of a text that change the folder of its own shell. */
function ownFolderChanges(text: string): ReadonlySet<number> {
  if (!FOLDER_CHANGE_TEXT_RE.test(text)) {
    return new Set();
  }
  const changes = findInvocations(text).invocations.filter(changesFolder);
  return new Set(changes.map(({ words }) => (words[0] as ShellWord).start));
}

/**
 * The folder after a command (ADR-048, nineteenth and twenty-first reviews): `cd web` in the
 * text's own shell moves it to that project folder; any other folder change (`cd "$D"`, `pushd`,
 * a `cd` in a subshell, whose end the reader does not follow), and any other command that may
 * change where a later manager call runs (`. ./env.sh`, `eval`, `export npm_config_prefix=x`;
 * shell-state-changes.ts), leaves it unknown.
 */
function folderAfter(at: string | undefined, words: ShellCommand, isOwn: boolean) {
  const values = words.map((word) => word.value);
  if (!changesShellState(words)) {
    return at;
  }
  if (!FOLDER_CHANGES.has(programName(values))) {
    return undefined;
  }
  const [program, target, ...rest] = values;
  const isPlain = target !== undefined && !NOT_PLAIN_FOLDER_RE.test(target);
  const isCd = program === CHANGE_FOLDER && rest.length === 0 && isPlain && isOwn;
  return at === undefined || !isCd ? undefined : projectPathFrom(at, target);
}

/** One file of the project and the shell texts it holds. */
export interface CommandFile {
  readonly path: string;
  readonly text: string;
  readonly texts: readonly PlacedCommandText[];
}

/**
 * The commands of the shell texts of one file. A `cd` to a folder that holds no project file
 * leaves the folder unknown: no script of the project runs there, and a chain of `cd d` would
 * otherwise give each command a longer path.
 */
export function fileCommands(
  { path, text: fileText, texts }: CommandFile,
  isFolder: (folder: string) => boolean,
): ProjectCommand[] {
  const starts = lineStarts(fileText);
  const isKept = (next: string) => isFolder(next) || isFolder(folderOf(next));
  return texts.flatMap(({ offset, text, folder, script }) => {
    const commands = PARSED_COMMAND_READER.commands(text).filter((words) => words.length > 0);
    const lastStart = lastCommandStart(text);
    const takesAppended = script !== undefined && lastTakesAppended(text, lastStart);
    const firstLine = lineOf(starts, offset);
    const textStarts = lineStarts(text);
    const ownChanges = ownFolderChanges(text);
    let at = folder;
    return commands.map((words) => {
      const values = words.map((word) => word.value);
      const start = (words[0] as ShellWord).start;
      const line = firstLine + lineOf(textStarts, start) - 1;
      const isLast = start === lastStart;
      const command = { path, line, folder: at, values, script, isLast, takesAppended };
      const next = folderAfter(at, words, ownChanges.has(start));
      at = next === undefined || isKept(next) ? next : undefined;
      return command;
    });
  });
}

/**
 * Whether a word appended to a text is the last word of its last command: not in a comment, a
 * heredoc, or a text that the word makes a syntax error (`fi -it`).
 */
export function lastTakesAppended(text: string, lastStart = lastCommandStart(text)): boolean {
  const appended = ownParsedCommands(`${text} ${APPENDED_PROBE}`).at(-1);
  return (
    lastStart !== undefined &&
    (appended?.[0] as ShellWord | undefined)?.start === lastStart &&
    appended?.at(-1)?.value === APPENDED_PROBE
  );
}

/** Where the last command of a text's own shell starts. */
const lastCommandStart = (text: string): number | undefined =>
  (ownParsedCommands(text).at(-1)?.[0] as ShellWord | undefined)?.start;

/** The folder of a project path, `""` for the root. */
const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));
