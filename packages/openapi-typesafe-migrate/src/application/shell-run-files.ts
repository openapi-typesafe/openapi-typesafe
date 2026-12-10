import type { ProjectCommand } from "../domain/project-commands.js";
import { projectPathFrom } from "../domain/relative-references.js";
import { type ShellFileUse, shellFileUse } from "../domain/shell-file-uses.js";
import type { TextRunFile } from "../domain/text-run-files.js";
import type { ProjectCommandIndex } from "./project-command-index.js";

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
}

export const NO_SHELL_RUN_FILES: ShellRunFiles = { wholeRuns: new Set(), partRuns: new Set() };

const PATH_SEPARATOR = "/";
const LINE_KEY_SEPARATOR = ":";
/** A word whose value the run gives, which names no file the tool can find. */
const EXPANDED_RE = /[$`*?]/;

/** A command's use of files, by the line it is on. */
type LineUse = { readonly command: ProjectCommand; readonly use: ShellFileUse };

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

/** A word as a command writes it, and the folders it may be relative to. */
type WrittenPlace = Pick<TextRunFile, "path" | "folder" | "written"> & {
  readonly folders?: readonly string[];
};

/**
 * The listed paths a word names: from the folder its text starts in (the file's own folder when
 * unknown), and from the folders the commands that hold it run in.
 */
function listedPath(place: WrittenPlace, listed: ReadonlySet<string>): string[] {
  if (EXPANDED_RE.test(place.written)) {
    return [];
  }
  const folders = [place.folder ?? folderOf(place.path), ...(place.folders ?? [])];
  return folders.flatMap((folder) => {
    const path = projectPathFrom(folder, place.written);
    return path !== undefined && listed.has(path) ? [path] : [];
  });
}

/** The uses of part readers and of shells that run their input, grouped by line. */
function usesByLine(commands: readonly ProjectCommand[]) {
  const byLine = new Map<string, LineUse[]>();
  for (const command of commands) {
    const use = shellFileUse(command.values);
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
function linePartRuns(line: readonly LineUse[], listed: ReadonlySet<string>): string[] {
  if (!line.some(({ use }) => use.kind === "runs-input")) {
    return [];
  }
  return line.flatMap(({ command, use }) =>
    use.kind === "reads-part"
      ? use.words.flatMap((written) => listedPath({ ...command, written }, listed))
      : [],
  );
}

/** The files the project's commands run whole or in part with a shell (above). */
export async function planShellRunFiles(
  listed: ReadonlySet<string>,
  commandIndex: () => Promise<ProjectCommandIndex>,
): Promise<ShellRunFiles> {
  const { commands, runFiles } = await commandIndex();
  const wholeRuns = new Set(runFiles.flatMap((place) => listedPath(place, listed)));
  const part = [...usesByLine(commands)].flatMap((line) => linePartRuns(line, listed));
  return { wholeRuns, partRuns: new Set(part.filter((path) => !wholeRuns.has(path))) };
}
