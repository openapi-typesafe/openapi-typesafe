import type { ProjectCommand } from "../domain/project-commands.js";
import { projectPathFrom } from "../domain/relative-references.js";
import { type ShellFileUse, shellFileUse } from "../domain/shell-file-uses.js";
import type { ProjectCommandIndex } from "./project-command-index.js";

/**
 * The project files that a shell runs whatever their name (ADR-048, twenty-fourth review): a
 * shell or `source` given the file (`bash ci/cmds.txt`, `sh ci/gen.md`, `. ./cmds.txt`), or `cat`
 * passing it to a shell on the same line (`cat cmds.txt | bash`), runs it whole, so it is read
 * as a shell script. Another reader passing a part of it to a shell on the same line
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

/** The listed path a command's word names, from the folder the command runs in. */
function listedPath(command: ProjectCommand, word: string, listed: ReadonlySet<string>) {
  if (EXPANDED_RE.test(word)) {
    return [];
  }
  const path = projectPathFrom(command.folder ?? folderOf(command.path), word);
  return path !== undefined && listed.has(path) ? [path] : [];
}

/** The uses of the commands, grouped by the line of a file they are on. */
function usesByLine(commands: readonly ProjectCommand[]) {
  const byLine = new Map<string, LineUse[]>();
  for (const command of commands) {
    const use = shellFileUse(command.values);
    if (use.kind !== "none") {
      const key = `${command.path}${LINE_KEY_SEPARATOR}${command.line}`;
      byLine.set(key, [...(byLine.get(key) ?? []), { command, use }]);
    }
  }
  return byLine.values();
}

/** The files the uses of one line run, whole and in part. */
function lineRuns(line: readonly LineUse[], listed: ReadonlySet<string>) {
  const isFed = line.some(({ use }) => use.kind === "runs-input");
  const whole: string[] = [];
  const part: string[] = [];
  for (const { command, use } of line) {
    if (use.kind === "runs") {
      whole.push(...listedPath(command, use.word, listed));
    } else if (use.kind === "reads" && isFed) {
      const paths = use.words.flatMap((word) => listedPath(command, word, listed));
      (use.isWhole ? whole : part).push(...paths);
    }
  }
  return { whole, part };
}

/** The files the project's commands run whole or in part with a shell (above). */
export async function planShellRunFiles(
  listed: ReadonlySet<string>,
  commandIndex: () => Promise<ProjectCommandIndex>,
): Promise<ShellRunFiles> {
  const { commands } = await commandIndex();
  const runs = [...usesByLine(commands)].map((line) => lineRuns(line, listed));
  return {
    wholeRuns: new Set(runs.flatMap(({ whole }) => whole)),
    partRuns: new Set(runs.flatMap(({ part }) => part)),
  };
}
