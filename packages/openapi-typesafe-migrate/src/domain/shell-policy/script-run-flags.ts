import { passedFlags } from "./caller-arguments.js";

/**
 * The old flags that a project file passes where it runs a script by its path (`sh gen.sh -it`
 * in a package.json script, a recipe or a CI step): the words after the path, up to the end of
 * the command. They only name flags in the step of the script's `$1` or `"$@"`
 * (shell-callers.ts): anyone may run the script with other words, so none is renamed there.
 */

/** The characters of a file name, which a name that only ends with a segment has before it. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
/** Where the command that runs the script ends: a shell operator, a quote, or the line's end. */
const COMMAND_END_RE = /[;&|`"'()\n\r]/;
const BLANKS_RE = /\s+/;

/** The words after each whole occurrence of `segment` in `text`, up to its command's end. */
function wordsAfter(text: string, segment: string): string[] {
  const words: string[] = [];
  for (let at = text.indexOf(segment); at >= 0; at = text.indexOf(segment, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + segment.length] ?? "";
    if (NAME_CHARACTER_RE.test(before) || NAME_CHARACTER_RE.test(after)) {
      continue;
    }
    const rest = text.slice(at + segment.length);
    const end = rest.search(COMMAND_END_RE);
    const command = end < 0 ? rest : rest.slice(0, end);
    words.push(...command.split(BLANKS_RE).filter((word) => word !== ""));
  }
  return words;
}

/** The old flags that `text` passes after the script whose last path segment is `segment`. */
export const runFlagsIn = (text: string, segment: string): readonly string[] =>
  passedFlags(wordsAfter(text, segment)).flags;
