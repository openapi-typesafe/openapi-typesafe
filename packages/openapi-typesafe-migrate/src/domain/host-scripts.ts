import type { Finding, Locate } from "./argument-findings.js";
import { HOST_VALUE, placedTogether, standIn } from "./host-words.js";
import type { OpenWords } from "./open-words.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import {
  type EmbeddedScript,
  type PlacedCharacters,
  placedScript,
  sliceCharacters,
} from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * What the policy of shell commands finds in the commands that a file of another language starts
 * (host-words.ts), with the steps in the words of the file.
 */

const BLANKS_RE = /\s+/;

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
  openWords: OpenWords,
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
  return placedScript(openWords.source, openWords.counted(text), "whole");
}
