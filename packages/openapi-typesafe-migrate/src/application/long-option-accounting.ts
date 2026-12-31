import type { ManualStep } from "../domain/migration-findings.js";
import { LONG_OPTION_RENAMES } from "../domain/package-names.js";
import type { DataFile } from "./data-value-mentions.js";
import { isNonRunFile, nonCommandLines } from "./non-run-files.js";
import type { CoversLine } from "./step-coverage.js";

/**
 * The second half of a mix (ADR-048, "Fail closed", stage (b)): a long option of the old
 * generator left in a final text. The new CLI and Node API name them otherwise
 * (LONG_OPTION_RENAMES), so a text that passes one to the new generator fails or is ignored.
 */

const NEWLINE = "\n";
/** Cheap tests that a text may name a long option, before its lines are read. */
const LONG_OPTION_HINTS = ["immutable-types", "immutableTypes", "array-length", "ArrayLength"];
/**
 * An option-like word: a name with or without its two dashes, not part of a longer word. A word
 * that is a key of LONG_OPTION_RENAMES is a long option of the old generator, so the map is the
 * one list of them.
 */
const OPTION_WORD_RE = /(?<![\w-])(?:--)?[A-Za-z][\w-]*/g;

/** The long options of the old generator a line names, each once. */
export const longOptionsOf = (line: string): Set<string> =>
  new Set(
    [...line.matchAll(OPTION_WORD_RE)]
      .map((match) => match[0])
      .filter((word) => LONG_OPTION_RENAMES.has(word)),
  );

/**
 * The `old-flag-left` steps of a final text: one for each long option of the old generator it
 * still names outside prose (not in a document, non-run-files.ts, and not in a comment line) and
 * no step there answers for.
 */
export function longOptionSteps(file: DataFile, covers: CoversLine): ManualStep[] {
  if (!LONG_OPTION_HINTS.some((hint) => file.text.includes(hint))) {
    return [];
  }
  if (!file.isRun && isNonRunFile(file.path, file.text)) {
    return [];
  }
  const lines = file.text.split(NEWLINE);
  const comments = nonCommandLines(file.path, lines);
  return lines.flatMap((text, index) => {
    const line = index + 1;
    if (comments.has(index)) {
      return [];
    }
    const location = `${file.path}:${line}`;
    const flags = [...longOptionsOf(text)].filter(
      (word) => !covers(file.path, line, { kind: "flag", word }),
    );
    return flags.map((flag): ManualStep => ({ kind: "old-flag-left", location, flag }));
  });
}
