import { maskExpansions } from "./make-expansions.js";
import { readMakeLines } from "./make-lines.js";
import type { ManualStep } from "./migration-findings.js";
import { oldPackageWord } from "./old-package-words.js";
import { lineAt } from "./text-lines.js";

/**
 * A file that a Makefile includes but the project does not list (git ignores it: `.env`,
 * `local.mk`) is each developer's own: the tool does not migrate it, and a value it sets may
 * differ on another machine. When it names an old package, a value from it may run the old
 * generator, and renaming flags in committed files for it would leave the two out of step. So
 * the tool does not read its values: the include is one the tool cannot read, the flags after
 * a variable it may set are kept (make-values.ts), and a manual step names the file and line.
 *
 * A file names an old package by the rule the migration reads commands with (old-package-words.ts):
 * a whole word that is the package's name (`openapi-typescript@7`, `npm:openapi-fetch`), a file of
 * it in `node_modules`, or a path to the generator's binary. A longer name that starts with one
 * (`openapi-typescript-codegen`) is another package, and make's comments are not read. The words
 * are what blanks, quotes and make's and the shell's operators part, so `GEN=npx
 * openapi-typescript` and `$(PKG),openapi-typescript)` name it too. A continued line break is a
 * blank, as make joins the lines first. An expansion glued to a word ends the name, by the
 * rule of the listed files too (`oldPackageWord`): `openapi-typescript$(V)` names it, and
 * `$$openapi` in a recipe is the shell's variable `openapi`, not the package. The step shows
 * the whole word as the file writes it, with its expansions (`openapi-typescript$(V)`,
 * `$(BIN)/openapi-typescript`), not the part that names the package.
 */

/** What parts the words of a Makefile or a command in it. */
const WORD_RE = /[^\s=:;,()'"`{}|&<>]+/g;
/** A character that the words of `WORD_RE` hold. */
const WORD_CHAR_RE = /[^\s=:;,()'"`{}|&<>]/;
/** A reference of the shell after make's `$$` (`$${X}`, `$$(pwd)`), with no nesting. */
const SHELL_REFERENCE_RE = /\$\$[({][^\s(){}]*[)}]/g;
const MASK = "_";
const ESCAPED_DOLLAR = "$$";
const CONTINUATION = "\\\n";
/** A continuation blanked, as long as it is, so every word keeps its offset. */
const BLANKED_CONTINUATION = "  ";
const COMMENT = "#";

/** Where an ignored file names an old package: its path, the line, and the name. */
export interface IgnoredSource {
  readonly path: string;
  readonly line: number;
  readonly word: string;
}

/** A text with make's comments blanked, so every word keeps its offset. */
function withoutComments(text: string): string {
  const comments = readMakeLines(text).hidden.filter(({ start }) => text[start] === COMMENT);
  const parts: string[] = [];
  let kept = 0;
  for (const { start, end } of comments) {
    parts.push(text.slice(kept, start), " ".repeat(end - start));
    kept = end;
  }
  parts.push(text.slice(kept));
  return parts.join("");
}

/**
 * The word as the file writes it around the offset `at`, read with each make expansion and each
 * shell reference after `$$` as one word of the same length, so `$(BIN)/openapi-typescript` and
 * `$${X}/openapi-typescript` are one word each.
 */
function writtenWordAt(joined: string, at: number): string {
  const masked = maskExpansions(joined).replace(
    SHELL_REFERENCE_RE,
    (reference) => `${ESCAPED_DOLLAR}${MASK.repeat(reference.length - ESCAPED_DOLLAR.length)}`,
  );
  let start = at;
  let end = at;
  while (start > 0 && WORD_CHAR_RE.test(masked[start - 1] as string)) {
    start--;
  }
  while (end < masked.length && WORD_CHAR_RE.test(masked[end] as string)) {
    end++;
  }
  return joined.slice(start, end);
}

/** The first word in the text of an ignored file that names an old package, or undefined. */
export function oldPackageMention(path: string, text: string): IgnoredSource | undefined {
  const joined = withoutComments(text).replaceAll(CONTINUATION, BLANKED_CONTINUATION);
  for (const found of joined.matchAll(WORD_RE)) {
    if (oldPackageWord(found[0]) !== undefined) {
      const word = writtenWordAt(joined, found.index);
      return { path, line: lineAt(text, found.index), word };
    }
  }
  return undefined;
}

/** The manual step for an ignored file that names an old package. */
export const ignoredSourceStep = ({ path, line, word }: IgnoredSource): ManualStep => ({
  kind: "ignored-file-names-package",
  location: `${path}:${line}`,
  word,
});
