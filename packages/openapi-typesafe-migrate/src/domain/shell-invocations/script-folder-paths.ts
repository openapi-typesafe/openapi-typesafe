/**
 * A path a script writes from its own folder (round 24): `"$(dirname "$0")/cmds.txt"`,
 * `"${0%/*}/cmds.txt"`, `"$(dirname "${BASH_SOURCE[0]}")/cmds.txt"`, `"$(cd "$(dirname "$0")"
 * && pwd)/cmds.txt"`. The shell gives `$0` the path the script was run by, so the path names the
 * file beside the script whatever folder runs it. Its key starts with a mark for that folder,
 * which the readers of run files resolve from the file that holds the text (shell-run-files.ts);
 * the mark holds braces, so any reader that takes the key as plain text treats it as a file it
 * cannot name (data-destinations.ts `isUnplainWord`).
 */

/** The mark of the folder of the script that writes a path. */
export const SCRIPT_FOLDER_MARK = "{script-folder}";

const SCRIPT = String.raw`(?:\$0|\$\{0\}|\$\{BASH_SOURCE(?:\[0\])?\}|\$BASH_SOURCE)`;
const DIRNAME = String.raw`\$\(dirname ${SCRIPT}\)`;
const CD_DIRNAME = String.raw`\$\(cd ${DIRNAME} *(?:&&|;) *pwd(?: -P)?\)`;
const TRIMMED = String.raw`\$\{(?:0|BASH_SOURCE(?:\[0\])?)%/\*\}`;
/** A path from the script's folder, its double quotes taken off: the folder, then the rest. */
const SCRIPT_FOLDER_PATH_RE = new RegExp(`^(?:${CD_DIRNAME}|${DIRNAME}|${TRIMMED})/(.+)$`);
const DOUBLE_QUOTES_RE = /"/g;
/** Text in the rest that the shell expands: the file is then not known. */
const EXPANDING_RE = /[$`*?[{~']/;

/**
 * The path a word writes from the folder of its script, marked (above); undefined for any other
 * word, or one whose rest the shell expands.
 */
export function scriptFolderPath(raw: string): string | undefined {
  const rest = SCRIPT_FOLDER_PATH_RE.exec(raw.replace(DOUBLE_QUOTES_RE, ""))?.[1];
  return rest === undefined || EXPANDING_RE.test(rest)
    ? undefined
    : `${SCRIPT_FOLDER_MARK}/${rest}`;
}
