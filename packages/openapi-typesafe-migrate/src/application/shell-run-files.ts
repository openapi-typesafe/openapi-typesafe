import { globMatcher } from "../domain/glob-paths.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import { projectPathFrom } from "../domain/relative-references.js";
import { type ShellFileUse, shellFileUse } from "../domain/shell-file-uses.js";
import { MAYBE_RUN_MARK } from "../domain/shell-invocations/find-run-files.js";
import { SCRIPT_FOLDER_MARK } from "../domain/shell-invocations/script-folder-paths.js";
import type { TextRunFile } from "../domain/text-run-files.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The project files that a shell runs whatever their name (ADR-048, twenty-fourth review and
 * round 23). The one shell reader finds the files run whole (`bash ci/cmds.txt`, `sudo sh F`,
 * `bash < F`, `cat F | bash`, `eval "$(cat F)"`, text-run-files.ts): each is read as a shell
 * script. Another reader passing a part of a file to a shell on the same line
 * (`sh -c "$(sed -n 2p docs/run.md)"`) runs some of its lines, which the tool does not pick out,
 * so the file gets a step where it names the old generator, even when its kind never runs.
 */
export interface ShellRunFiles {
  /** The files a shell runs whole: read as shell scripts. */
  readonly wholeRuns: ReadonlySet<string>;
  /** The files a shell runs a part of: they get a step for an old name. */
  readonly partRuns: ReadonlySet<string>;
  /**
   * Whether a shell runs a file the tool cannot name (`bash "$f"`, `echo f | xargs bash`;
   * round 24): any file the migration does not read may be that one, so each that names the old
   * generator gets the step a part run gets.
   */
  readonly isAnyFileRun: boolean;
}

export const NO_SHELL_RUN_FILES: ShellRunFiles = {
  wholeRuns: new Set(),
  partRuns: new Set(),
  isAnyFileRun: false,
};

const PATH_SEPARATOR = "/";
const LINE_KEY_SEPARATOR = ":";
/** A word whose value the run gives, which names no file the tool can find. */
const EXPANDED_RE = /[$`{~]/;
/** A glob: the files it names are matched against the project's files. */
const GLOB_RE = /[*?[]/;

/** A command's use of files, by the line it is on. */
type LineUse = { readonly command: ProjectCommand; readonly use: ShellFileUse };

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

/** A word as a command writes it, and the folders it may be relative to. */
type WrittenPlace = Pick<TextRunFile, "path" | "folder" | "written"> & {
  readonly folders?: readonly string[];
};

/** The project's files, and a glob's matches among them, each glob matched once. */
interface ListedMatcher {
  readonly listed: ReadonlySet<string>;
  readonly matches: (glob: string) => readonly string[];
}

/** The matcher of the project's files `listed` (above). */
function listedMatcher(listed: ReadonlySet<string>): ListedMatcher {
  return { listed, matches: globMatcher(listed) };
}

/**
 * The listed paths a word names: from the folder its text starts in (the file's own folder when
 * unknown), and from the folders the commands that hold it run in. A glob names the listed files
 * it matches; a path from the script's folder starts at the folder of the file that holds it.
 * Undefined where the word may name any file: the tool cannot see which.
 */
function listedPaths(place: WrittenPlace, matcher: ListedMatcher): string[] | undefined {
  const isFromScript = place.written.startsWith(SCRIPT_FOLDER_MARK);
  const written = isFromScript
    ? place.written.slice(SCRIPT_FOLDER_MARK.length + PATH_SEPARATOR.length)
    : place.written;
  if (written === "*" || EXPANDED_RE.test(written)) {
    return undefined;
  }
  const folders = isFromScript
    ? [folderOf(place.path)]
    : [place.folder ?? folderOf(place.path), ...(place.folders ?? [])];
  return folders.flatMap((folder) => {
    const path = projectPathFrom(folder, written);
    if (path === undefined) {
      return [];
    }
    return GLOB_RE.test(path) ? matcher.matches(path) : matcher.listed.has(path) ? [path] : [];
  });
}

/** The uses of part readers and of shells that run their input, grouped by line. */
function usesByLine(commands: readonly ProjectCommand[]) {
  const byLine = new Map<string, LineUse[]>();
  for (const command of commands) {
    const use = readingFile(command.path, () => shellFileUse(command.values));
    if (use.kind !== "none") {
      const key = `${command.path}${LINE_KEY_SEPARATOR}${command.line}`;
      const line = byLine.get(key) ?? [];
      line.push({ command, use });
      byLine.set(key, line);
    }
  }
  return byLine.values();
}

/** The files the part readers of one line pass to a shell that runs its input. */
function linePartRuns(line: readonly LineUse[], matcher: ListedMatcher): string[] {
  if (!line.some(({ use }) => use.kind === "runs-input")) {
    return [];
  }
  return line.flatMap(({ command, use }) =>
    use.kind === "reads-part"
      ? use.words.flatMap((written) => listedPaths({ ...command, written }, matcher) ?? [])
      : [],
  );
}

/** The files the project's commands run whole or in part with a shell (above). */
export async function planShellRunFiles(
  listed: ReadonlySet<string>,
  commandIndex: () => Promise<ProjectCommandIndex>,
): Promise<ShellRunFiles> {
  const { commands, runFiles } = await commandIndex();
  const matcher = listedMatcher(listed);
  const isMaybe = (place: WrittenPlace): boolean => place.written.startsWith(MAYBE_RUN_MARK);
  const named = runFiles
    .filter((place) => !isMaybe(place))
    .map((place) => listedPaths(place, matcher));
  // A find whose names the tool cannot read may run any file under its folders (round 25).
  const maybe = runFiles.filter(isMaybe).map((place) => {
    const written = place.written.slice(MAYBE_RUN_MARK.length);
    return listedPaths({ ...place, written }, matcher);
  });
  const wholeRuns = new Set(named.flatMap((paths) => paths ?? []));
  const isAnyFileRun = [...named, ...maybe].some((paths) => paths === undefined);
  const part = [...usesByLine(commands)].flatMap((line) => linePartRuns(line, matcher));
  const partRuns = new Set(
    [...part, ...maybe.flatMap((paths) => paths ?? [])].filter((path) => !wholeRuns.has(path)),
  );
  return { wholeRuns, partRuns, isAnyFileRun };
}
