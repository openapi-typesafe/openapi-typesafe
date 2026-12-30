import type { Finding, Locate } from "./argument-findings.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import {
  type EmbeddedScript,
  type PlacedCharacters,
  placedScript,
  sliceCharacters,
} from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * The shell text of a command that a file of another language starts itself, with what stands
 * for the parts that the language fills. An expansion of a name that no script sets stands for
 * each, so the policy reads it as a value it cannot see, and a step names what the file writes.
 */

/** A value of the language: a word, or words where the shell splits it. */
export const HOST_VALUE = "$" + "{__host_value}";
const BLANKS_RE = /\s+/;

/** Text that stands for a piece of the Source, each of its characters placed at the piece. */
export const standIn = (text: string, { start, end }: Span): PlacedCharacters => ({
  text,
  offsets: Array.from(text, () => start),
  ends: Array.from(text, () => end),
});

/** Placed texts one after the other. */
export const placedTogether = (parts: readonly PlacedCharacters[]): PlacedCharacters => ({
  text: parts.map(({ text }) => text).join(""),
  offsets: parts.flatMap(({ offsets }) => offsets),
  ends: parts.flatMap(({ ends }) => ends),
});

/** A step that names a flag with a value of the language names it as the file writes it. */
function writtenFlag(finding: Finding, source: string): Finding {
  const { manualStep, wordSpan } = finding;
  const isNamed = manualStep?.kind === "old-flag-left" && manualStep.flag.includes(HOST_VALUE);
  return isNamed && wordSpan !== undefined
    ? {
        ...finding,
        manualStep: { ...manualStep, flag: source.slice(wordSpan.start, wordSpan.end) },
      }
    : finding;
}

/**
 * Whether an option of a text holds a value in single quotes (`-it'${x}'`), where the shell reads
 * the stand-in as text: the word may be an old flag that no reader sees, so nothing is changed.
 */
const hidesValue = ({ script }: EmbeddedRead): boolean =>
  script.text
    .split(BLANKS_RE)
    .some((word) => word.startsWith("-") && word.includes("'") && word.includes(HOST_VALUE));

/** The findings of the commands that a file of another language starts, placed in the file. */
export const hostFindings = (
  source: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
): Finding[] =>
  embeddedFindings(
    source,
    reads.filter((read) => !hidesValue(read)),
    locate,
  ).map((finding) => writtenFlag(finding, source));

/** The script of a placed text in which the language fills the spans of `holes`, in order. */
export function filledScript(
  source: string,
  placed: PlacedCharacters,
  holes: readonly Span[],
): EmbeddedScript {
  const parts: PlacedCharacters[] = [];
  let from = 0;
  for (const { start, end } of holes) {
    const written = { start: placed.offsets[start] ?? 0, end: placed.ends[end - 1] ?? 0 };
    parts.push(sliceCharacters(placed, from, start), standIn(HOST_VALUE, written));
    from = end;
  }
  const text = placedTogether([...parts, sliceCharacters(placed, from)]);
  return placedScript(source, text, "whole");
}
