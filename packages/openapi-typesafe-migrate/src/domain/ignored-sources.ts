import { oldPackageMentionIn } from "./ignored-file-words.js";
import { readMakeLines } from "./make-lines.js";
import type { ManualStep } from "./migration-findings.js";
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
 * (`openapi-typescript-codegen`) is another package, and make's comments are not read. The
 * words are read as those of a listed file (ignored-file-words.ts), so `GEN=npx
 * openapi-typescript`, `$(or $(T),openapi-fetch)` and `openapi-typescript$(V)` name it, and
 * `$$openapi` in a recipe is the shell's variable `openapi`, not the package. A continued line
 * break is a blank, as make joins the lines first. The step shows the whole word as the file
 * writes it, with its expansions (`openapi-typescript$(V)`, `$(BIN)/openapi-typescript`).
 */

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

/** The first word in the text of an ignored file that names an old package, or undefined. */
export function oldPackageMention(path: string, text: string): IgnoredSource | undefined {
  const joined = withoutComments(text).replaceAll(CONTINUATION, BLANKED_CONTINUATION);
  const found = oldPackageMentionIn(joined);
  return found === undefined
    ? undefined
    : { path, line: lineAt(text, found.start), word: joined.slice(found.start, found.end) };
}

/** The manual step for an ignored file that names an old package. */
export const ignoredSourceStep = ({ path, line, word }: IgnoredSource): ManualStep => ({
  kind: "ignored-file-names-package",
  location: `${path}:${line}`,
  word,
});
