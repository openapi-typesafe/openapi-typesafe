import { commandRoles } from "../command-roles.js";
import { folderOf } from "../make-includes.js";
import { projectPathFrom } from "../relative-references.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";

/**
 * The project files that a script runs in its own shell (`source ./env.sh`, `. ./.env`), by
 * their paths. Bash reads a path with a `/` from the current folder; a path without one is
 * looked for on `PATH` first, so the tool does not know that file.
 */

/** Programs that run another file in the same shell, so it may set any variable. */
export const SOURCE_PROGRAMS: ReadonlySet<string> = new Set(["source", "."]);
/** Programs that change the current folder, from which a later source path starts. */
const FOLDER_PROGRAMS: ReadonlySet<string> = new Set(["cd", "pushd", "popd", "dirs"]);
const SEPARATOR = "/";
const TRAILING_SEPARATOR_RE = /\/$/;
/** A path word with an expansion, a glob, a brace, a tilde or an escape is not plain text. */
const NOT_PLAIN_RE = /[$`*?[\]{}~\\]/;
/**
 * A path from a script's folder, its quotes taken off: `"$(dirname "$0")/lib.sh"`, the folder of
 * the script that started the shell (the first group), or `${BASH_SOURCE[0]}`, the folder of
 * the file itself; the rest of the path after the `/` (the second group).
 */
const SCRIPT_FOLDER_RE = /^\$\(dirname \$(?:(0|\{0\})|\{BASH_SOURCE(?:\[0\])?\})\)\/(.+)$/;
/** A script's folder alone, as `cd` names it: `$(dirname "$0")`, quotes taken off. */
const SCRIPT_FOLDER_ONLY_RE = /^\$\(dirname \$(?:(0|\{0\})|\{BASH_SOURCE(?:\[0\])?\})\)$/;
/**
 * The script's folder made absolute, quotes taken off: `$(cd "$(dirname "$0")" && pwd)`, which
 * names the folder that `$(dirname "$0")` names (the first group).
 */
const ABSOLUTE_FOLDER_RE = /^\$\(cd (?:-- )?(\$\(dirname [^()]*\)) && pwd(?: -P)?\)/;
const QUOTE_RE = /"/g;
const SINGLE_QUOTE = "'";

/** A script-folder text with its absolute form (`$(cd … && pwd)`) read as `$(dirname …)`. */
const plainFolderForm = (text: string): string => text.replace(ABSOLUTE_FOLDER_RE, "$1");
/** A word `source` or `.` on its own: a text without one runs no other file. */
const SOURCE_TEXT_RE = /(?:^|[\s;&|(){}`])(?:source|\.)[ \t]/m;

/** Whether a command runs another file in its shell, by its first word or its program. */
export function isSourceCommand(words: ShellCommand): boolean {
  const { program } = commandRoles(words);
  const first = words[0]?.value ?? "";
  return SOURCE_PROGRAMS.has(first) || SOURCE_PROGRAMS.has(words[program ?? -1]?.value ?? "");
}

/**
 * The path word of a source that the tool may read: `source FILE` or `. FILE` with no other
 * word, so no assignment before it and no arguments for the file.
 */
export function sourcedPathWord(words: ShellCommand): ShellWord | undefined {
  const [program, path] = words;
  return words.length === 2 && SOURCE_PROGRAMS.has(program?.value ?? "") ? path : undefined;
}

/** The folders that a script file's current folder may be: its own folder, or the project's. */
export const runFolders = (path: string): readonly string[] => [...new Set([folderOf(path), ""])];

/** Where the source paths of a script start from. */
export interface SourceFolders {
  /** The folders the script's current folder may be, its own first (`runFolders`). */
  readonly folders: readonly string[];
  /**
   * The folders of the scripts that may start its shell, which `$0` names: its own, run
   * directly, and those of the scripts that source it, up their chains; none where the tool
   * does not know them (a CI file sources it). The first folder without.
   */
  readonly zeroFolders?: readonly string[];
  /** The folder of the file itself, which `${BASH_SOURCE[0]}` names; the first folder without. */
  readonly ownFolder?: string;
  /**
   * Whether the shell left the folder it started in (`cd sub`): `$0` and `BASH_SOURCE` may be
   * paths from that folder, so a script-folder path names no folder the tool knows.
   */
  readonly isMoved?: boolean;
}

/** The folders a script-folder path starts from: `$0`'s, or the file's own. */
function scriptFolders(isZero: boolean, from: SourceFolders): readonly string[] {
  const own = from.ownFolder ?? from.folders[0];
  if (from.isMoved === true) {
    return [];
  }
  if (isZero) {
    return from.zeroFolders ?? from.folders.slice(0, 1);
  }
  return own === undefined ? [] : [own];
}

/**
 * The folders a script-folder target names (`$(dirname "$0")`, `$(dirname "$0")/..`), its
 * quotes taken off; undefined for any other target, or one whose folder the tool does not know.
 */
export function scriptFolderTargets(target: string, from: SourceFolders): string[] | undefined {
  const plain = plainFolderForm(target);
  const alone = SCRIPT_FOLDER_ONLY_RE.exec(plain);
  const withPath = alone === null ? SCRIPT_FOLDER_RE.exec(plain) : null;
  const match = alone ?? withPath;
  if (match === null) {
    return undefined;
  }
  const folders = scriptFolders(match[1] !== undefined, from);
  const rest = withPath?.[2];
  if (folders.length === 0 || rest === undefined) {
    return folders.length === 0 ? undefined : [...folders];
  }
  const paths = folders.map((folder) => projectPathFrom(folder, `${rest}${SEPARATOR}`));
  return paths.some((path) => path === undefined)
    ? undefined
    : paths.map((path) => (path ?? "").replace(TRAILING_SEPARATOR_RE, ""));
}

/**
 * The project paths a plain relative path names from each folder, or undefined for a path bash
 * does not read from the current folder, one that is not plain text, one outside the project, or
 * a script-folder path whose folder the tool does not know.
 */
export function sourcedCandidates(
  word: ShellWord,
  from: SourceFolders,
): readonly string[] | undefined {
  const { raw, value } = word;
  const fromScript = SCRIPT_FOLDER_RE.exec(plainFolderForm(raw.replace(QUOTE_RE, "")));
  if (fromScript !== null) {
    const folders = scriptFolders(fromScript[1] !== undefined, from);
    return folders.length === 0 ? undefined : plainCandidates(fromScript[2] ?? "", folders);
  }
  if (NOT_PLAIN_RE.test(raw) || !value.includes(SEPARATOR) || value.startsWith(SEPARATOR)) {
    return undefined;
  }
  return plainCandidates(value, from.folders);
}

/** The project paths a plain relative path names from each folder, or undefined. */
function plainCandidates(value: string, folders: readonly string[]): string[] | undefined {
  if (NOT_PLAIN_RE.test(value) || value.includes(SINGLE_QUOTE) || value.startsWith(SEPARATOR)) {
    return undefined;
  }
  const paths = folders.map((folder) => projectPathFrom(folder, value));
  return paths.some((path) => path === undefined || path === "")
    ? undefined
    : [...new Set(paths as string[])];
}

/**
 * The outermost scope that runs in a shell of its own (`( … )`, `sh -c`), so a folder change
 * there stays in it; undefined for a scope in the script's own shell.
 */
export function ownShellOf(scope: CommandScope): CommandScope | undefined {
  let found: CommandScope | undefined;
  for (let current: CommandScope | undefined = scope; current; current = parentOf(current)) {
    if (current.kind === "subshell" || current.kind === "shell") {
      found = current;
    }
  }
  return found;
}

/** Whether a command runs `cd`, `pushd` or `popd`, in any shell. */
export const movesFolder = ({ words }: Invocation): boolean =>
  FOLDER_PROGRAMS.has(words[commandRoles(words).program ?? -1]?.value ?? "");

/** Whether a command may change the folder of the script's shell (`cd`, not `(cd x && …)`). */
export const changesFolder = (invocation: Invocation): boolean =>
  movesFolder(invocation) && ownShellOf(invocation.scope) === undefined;

/** The commands of a text, where it may source a file; none for a text with no source. */
export const sourcingInvocations = (text: string): readonly Invocation[] =>
  SOURCE_TEXT_RE.test(text) ? findInvocations(text).invocations : [];

/** The path words of the sources of a text that the tool may read, before any folder. */
export function sourcedPathWords(text: string): readonly ShellWord[] {
  return sourcingInvocations(text).flatMap(({ words }) => sourcedPathWord(words) ?? []);
}
