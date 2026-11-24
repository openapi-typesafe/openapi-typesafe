import type { ManualStep } from "./migration-findings.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import { lineAt } from "./text-lines.js";

/**
 * A file that a Makefile includes but the project does not list (git ignores it: `.env`,
 * `local.mk`) is each developer's own: the tool does not migrate it, and a value it sets may
 * differ on another machine. When it names an old package, a value from it may run the old
 * generator, and renaming flags in committed files for it would leave the two out of step. So
 * the tool does not read its values: the include is one the tool cannot read, the flags after
 * a variable it may set are kept (make-values.ts), and a manual step names the file and line.
 */

/** Where an ignored file names an old package: its path, the line, and the name. */
export interface IgnoredSource {
  readonly path: string;
  readonly line: number;
  readonly word: string;
}

/** The first old package name in the text of an ignored file, or undefined for none. */
export function oldPackageMention(path: string, text: string): IgnoredSource | undefined {
  const found = [...PACKAGE_RENAMES.keys()]
    .map((word) => ({ word, index: text.indexOf(word) }))
    .filter(({ index }) => index !== -1)
    .sort((left, right) => left.index - right.index || right.word.length - left.word.length)[0];
  if (found === undefined) {
    return undefined;
  }
  return { path, line: lineAt(text, found.index), word: found.word };
}

/** The manual step for an ignored file that names an old package. */
export const ignoredSourceStep = ({ path, line, word }: IgnoredSource): ManualStep => ({
  kind: "ignored-file-names-package",
  location: `${path}:${line}`,
  word,
});
