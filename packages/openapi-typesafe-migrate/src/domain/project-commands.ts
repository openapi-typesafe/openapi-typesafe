import type { CommandText } from "./file-command-texts.js";
import { projectPathFrom } from "./relative-references.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";
import { ownParsedCommands } from "./shell-policy/parsed-commands.js";
import {
  changesShellState,
  isInFunction,
  isOutOfOrder,
  stateChangeOrder,
} from "./shell-policy/shell-state-changes.js";
import { changesFolder } from "./shell-policy/source-paths.js";
import { programValues, variableNames } from "./shell-policy/variable-calls.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import { WordRunners } from "./word-runners.js";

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
  /**
   * Where another command starts among its words, which its program may run
   * (word-runners.ts): `run npm run gen`.
   */
  readonly innerAt?: number | undefined;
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
  /**
   * Where the character at an index of the text stands in the file, for a text that is not
   * written there as a shell reads it (host-command-texts.ts); a text without it is.
   */
  readonly offsetOf?: ((index: number) => number) | undefined;
}

const NEWLINE = "\n";
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const PATH_SEPARATOR = "/";
/** The builtins that change the folder of the commands after them. */
const FOLDER_CHANGES: ReadonlySet<string> = new Set(["cd", "pushd", "popd"]);
const CHANGE_FOLDER = "cd";
/**
 * Text that may hold a change of the shell's folder or state (shell-state-changes.ts), before
 * the commands are read for one: a builtin that changes it, a dot source or a manager setting.
 */
const FOLDER_CHANGE_TEXT_RE =
  /\b(?:cd|pushd|popd|source|eval|alias|trap)\b|(?:^|[\s;&|({])\.\s|npm_config_/i;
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

/** The 1-based line of a file on which the character at an index of a shell text of it is. */
export function textLines(fileText: string): (placed: PlacedCommandText) => LineOfIndex {
  const starts = lineStarts(fileText);
  return ({ offset, text, offsetOf }) => {
    if (offsetOf !== undefined) {
      return (index) => lineOf(starts, offsetOf(index));
    }
    const firstLine = lineOf(starts, offset);
    const own = lineStarts(text);
    return (index) => firstLine + lineOf(own, index) - 1;
  };
}

type LineOfIndex = (index: number) => number;

/** The program name of a command's values, without its folder. */
export const programName = (values: readonly string[]): string =>
  (values.find((value) => !ASSIGNMENT_RE.test(value)) ?? "").split(PATH_SEPARATOR).at(-1) ?? "";

/** How a command of a text may move the folder of later commands, from its scope (round 21). */
interface FolderReading {
  /** Whether it is a `cd` of the text's own shell, which `folderAfter` may follow. */
  readonly isOwn: boolean;
  /** Whether it runs in a function body: only where the function is called. */
  readonly isInFunction: boolean;
  /** Whether it runs in a loop or a branch: maybe more than once, or not at all. */
  readonly isOutOfOrder: boolean;
  /** Whether a change may run before it out of the text's order (a loop's next pass). */
  readonly isLater: boolean;
  /** Whether it changes its shell's state, also by calling a function that does. */
  readonly isChanging: boolean;
}

/**
 * The folder readings of the commands of a text, by the start of their first word. Only a text
 * with a folder change, a loop or a function can move a later command out of the text's order;
 * any other is read command by command (`folderAfter`).
 */
function folderReadings(text: string): ReadonlyMap<number, FolderReading> {
  if (!FOLDER_CHANGE_TEXT_RE.test(text)) {
    return new Map();
  }
  const { invocations } = findInvocations(text);
  const { isChanging, isLater } = stateChangeOrder(invocations);
  return new Map(
    invocations.map((invocation, index) => [
      (invocation.words[0] as ShellWord).start,
      {
        isOwn: changesFolder(invocation),
        isInFunction: isInFunction(invocation.scope),
        isOutOfOrder: isOutOfOrder(invocation.scope),
        isLater: isLater[index] === true,
        isChanging: isChanging[index] === true,
      },
    ]),
  );
}

/**
 * The folder after a command read with its scope: a command of a function body moves nothing
 * where it is written; a change in a loop or a branch, or a call of a function that changes the
 * folder, leaves it unknown; any other is `folderAfter`'s.
 */
function readFolderAfter(at: string | undefined, words: ShellCommand, read?: FolderReading) {
  if (read === undefined) {
    return folderAfter(at, words, false);
  }
  if (read.isInFunction) {
    return at;
  }
  if (read.isChanging && (read.isOutOfOrder || !changesShellState(words))) {
    return undefined;
  }
  return folderAfter(at, words, read.isOwn);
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
  const linesOf = textLines(fileText);
  const isKept = (next: string) => isFolder(next) || isFolder(folderOf(next));
  return texts.flatMap((placed) => {
    const { text, folder, script, holes } = placed;
    const { invocations } = findInvocations(text, holes);
    const names = variableNames(invocations);
    const commands = invocations.filter(({ words }) => words.length > 0);
    const lastStart = lastCommandStart(text);
    const takesAppended = script !== undefined && lastTakesAppended(text, lastStart);
    const lineAt = linesOf(placed);
    const readings = folderReadings(text);
    const runners = new WordRunners(invocations);
    let at = folder;
    return commands.map((invocation) => {
      const { words } = invocation;
      const values = programValues(invocation, names);
      const start = (words[0] as ShellWord).start;
      const line = lineAt(start);
      const isLast = start === lastStart;
      const read = readings.get(start);
      const here = read?.isLater === true ? undefined : at;
      const innerAt = runners.commandAt(invocation, values);
      const command = { path, line, folder: here, values, innerAt, script, isLast, takesAppended };
      const next = readFolderAfter(here, words, read);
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
