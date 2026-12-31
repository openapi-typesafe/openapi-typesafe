import { windowsSuffix } from "./command-roles.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import type { ShellWord } from "./shell-word-parts.js";

/**
 * A program word as a path, and its Windows suffix (`.cmd`), or "" for none. A step names the
 * word as written (its raw text), not this path.
 */
export interface ProgramPath {
  readonly path: string;
  readonly suffix: string;
}

const PATH_SEPARATOR = "/";
const WINDOWS_SEPARATOR_RE = /\\/g;
const QUOTE_RE = /["']/g;
/**
 * A `\` between two path segments and no `/` (`node_modules\.bin\openapi-typescript`): a path
 * of cmd.exe, which finds the `.cmd` of a bin by itself. A POSIX shell would read each `\` as an
 * escape and run a program that does not exist. A `\` at the start of a word
 * (`\openapi-typescript`, which skips an alias) or before a blank escapes a character, as the
 * shell reads it.
 */
const WINDOWS_SEPARATOR_BETWEEN_RE = /[^\\/\s]\\[^\\/\s]/;

/**
 * Whether a word is a Windows path (`WINDOWS_SEPARATOR_BETWEEN_RE`, no `/`). Two checks, not one
 * anchored expression: `^[^/]*…[^/]*$` tries the middle at each place `[^/]*` gives back, which
 * takes time that grows with the square of a long word.
 */
const isWindowsPath = (written: string): boolean =>
  !written.includes(PATH_SEPARATOR) && WINDOWS_SEPARATOR_BETWEEN_RE.test(written);

/** Whether a word as written, quotes aside, is a Windows path that cmd.exe reads. */
export const isWindowsPathWord = (raw: string): boolean => isWindowsPath(raw.replace(QUOTE_RE, ""));

/**
 * The path of a program word. In cmd.exe or PowerShell (`isWindowsShell`, set where the
 * front-end knows one of them runs the text) `\` separates folders instead of escaping the next
 * character, so the path is the word as written, quotes aside, with `/` for each `\`
 * (`node_modules\.bin\openapi-typescript.cmd`). In a POSIX shell `\` never separates folders:
 * it escapes the next character, or stays in the name (`"node_modules\.bin\x"` is one file
 * name on Linux), so the path is the word's value, and a word whose Windows reading alone names
 * the generator gets a step (decide.ts), not a rename.
 */
export function programPath(word: ShellWord, isWindowsShell = false): ProgramPath {
  const suffix = windowsSuffix(word.value);
  const written = word.raw.replace(QUOTE_RE, "");
  if (!isWindowsShell || (suffix === "" && !isWindowsPath(written))) {
    return { path: word.value, suffix };
  }
  return { path: written.replace(WINDOWS_SEPARATOR_RE, PATH_SEPARATOR), suffix };
}

/** The generator's name as a whole segment of a path, or with a version (`…@7`). */
const GENERATOR_SEGMENT_RE = new RegExp(`(?:^|[/\\\\])${GENERATOR_COMMAND}(?![\\w-])`);

/** Whether a program word runs the old generator: its name, its bin or a file of its package. */
export const namesGeneratorProgram = ({ value, raw }: ShellWord): boolean =>
  GENERATOR_SEGMENT_RE.test(value) || GENERATOR_SEGMENT_RE.test(raw.replace(QUOTE_RE, ""));
