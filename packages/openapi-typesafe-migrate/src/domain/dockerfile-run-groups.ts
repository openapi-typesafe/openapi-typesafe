import type { Finding } from "./argument-findings.js";
import type { FormInstruction } from "./dockerfile-entrypoints.js";
import { keptInSpans } from "./linked-renames.js";
import type { Span } from "./source/span.js";
import type { CallerFlags } from "./variable-flag-steps.js";

/**
 * An image and the runs that pass it words are one group (ADR-048, "Groups of linked renames"):
 * a run that passes old flags keeps the generator's name in the image's `ENTRYPOINT`, and the
 * flags of its `CMD`, which the run's words join or replace.
 */

/** The instructions whose words a run of the image gets. */
const RUN_KEYWORDS: ReadonlySet<string> = new Set(["ENTRYPOINT", "CMD"]);

/** The spans of the instructions that make the run of the image (above). */
const runSpans = (instructions: readonly FormInstruction[]): Span[] =>
  instructions
    .filter(({ keyword }) => RUN_KEYWORDS.has(keyword.toUpperCase()))
    .map(({ text }) => ({ start: text.offsets[0] ?? 0, end: (text.ends.at(-1) ?? 0) + 1 }));

/** The Dockerfile's findings, kept in its run for a caller that passes old flags, if any. */
export function keptRunFindings(
  findings: readonly Finding[],
  file: { readonly text: string; readonly instructions: readonly FormInstruction[] },
  calledWith: CallerFlags | undefined,
): readonly Finding[] {
  if (calledWith === undefined) {
    return findings;
  }
  return keptInSpans(findings, { text: file.text, spans: runSpans(file.instructions) }, calledWith);
}
