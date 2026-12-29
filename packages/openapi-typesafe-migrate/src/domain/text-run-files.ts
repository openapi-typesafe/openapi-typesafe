import { commandRoles } from "./command-roles.js";
import type { PlacedCommandText } from "./project-commands.js";
import { EVERY_FILE, fileKey } from "./shell-invocations/data-destinations.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";

/**
 * The files the shell texts of a project file run as shell scripts, found by the one shell
 * reader (round 23): its data model (data-destinations.ts) follows launchers (`sudo bash F`),
 * shell options with values (`bash -eo pipefail F`), input redirects (`bash < F`), readers
 * piped or substituted into a shell (`cat F | sh`, `eval "$(cat F)"`), `xargs -a F … sh -c {}`
 * and loops that evaluate the lines they read (`while read l; do eval "$l"; done < F`). A
 * program run by its path (`./gen.js`) runs by its own shebang, not as a shell script, so it
 * is left to the readers of its kind.
 */

/** A file a text runs as a shell script, by its name as the text writes it. */
export interface TextRunFile {
  /** The project file that holds the text. */
  readonly path: string;
  /** The folder the text starts in; undefined where it is not known. */
  readonly folder: string | undefined;
  /**
   * The folders the file's commands run in, where a `cd` moves them (`cd ci && bash cmds.txt`):
   * the name may be relative to any of them.
   */
  readonly folders: readonly string[];
  /**
   * The file's name as written, relative to that folder: a glob (`ci/*.txt`, `ci/**\/x.txt`
   * from `find`), a path from the script's own folder (script-folder-paths.ts), or `*` where the
   * run may name any file (`bash "$f"`, `xargs bash`; round 24).
   */
  readonly written: string;
}

/** Text that may hand a file to a shell: only such texts are read for it. */
const RUNS_FILE_HINT_RE = /\b(?:sh|bash|dash|ash|zsh|ksh|source|eval|xargs)\b|(?:^|[\s;&|({])\.\s/;
const FILE_PREFIX_LENGTH = fileKey("").length;

/** Whether a text may hand a file to a shell (above): only such a text runs one. */
export const mayRunFile = (text: string): boolean => RUNS_FILE_HINT_RE.test(text);

/** The keys of the files the texts' commands run by their path, as programs. */
function programKeys(invocations: ReturnType<typeof findInvocations>["invocations"]) {
  return new Set(
    invocations.flatMap(({ words }) => {
      const program = words[commandRoles(words).program ?? words.length];
      return program === undefined ? [] : [fileKey(program.value)];
    }),
  );
}

/**
 * The files the shell texts of the project file `path` run as shell scripts (above);
 * `foldersOf` gives the folders the file's commands that hold a word run in.
 */
export function textRunFiles(
  path: string,
  texts: readonly PlacedCommandText[],
  foldersOf: (word: string) => readonly string[],
): TextRunFile[] {
  return texts.flatMap(({ text, folder }) => {
    if (!RUNS_FILE_HINT_RE.test(text)) {
      return [];
    }
    const found = findInvocations(text);
    const programs = programKeys(found.invocations);
    return found.runFiles
      .filter((key) => (key === EVERY_FILE ? found.isAnyScriptRun : !programs.has(key)))
      .map((key) => {
        const written = key.slice(FILE_PREFIX_LENGTH);
        return { path, folder, folders: foldersOf(written), written };
      });
  });
}
