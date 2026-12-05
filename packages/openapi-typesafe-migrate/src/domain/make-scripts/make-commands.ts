import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { type EmbeddedScript, EmbeddedScriptBuilder } from "../source/embedded-script.js";
import { sourceOffset, sourceRange, sourceSpan } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { appendMakeText, type MakeText, rangesMakeText } from "./make-text.js";

/**
 * Where the make reader finds the command lines of make text (ADR-048 step 4): each range (a
 * recipe line, the value of an assignment, an argument of a make function) is read as make gives
 * it to a shell, with its references as holes and each `$$` as `$`, by the shared lexer and
 * InvocationFinder. Each simple command is a list of words placed in the make text: a word that
 * the text writes in one stretch has its span there; any other one carries where each of its
 * characters is written. No mask hides a reference from a splitter: a hole is a part of a word.
 */

/** A word of a script as a word of the make text it is derived from. */
function placedWord(script: EmbeddedScript, text: string, word: ShellWord): ShellWord {
  const span = word.written === undefined ? sourceSpan(script.map, word) : undefined;
  if (span !== undefined) {
    return {
      start: span.start,
      end: span.end,
      value: word.value,
      raw: text.slice(span.start, span.end),
    };
  }
  const offsets = word.written ?? Array.from(word.raw, (_, index) => word.start + index);
  const written = offsets.map((offset) => sourceOffset(script.map, offset));
  const { start, end } = sourceRange(script.map, word);
  return { start, end, value: word.value, raw: word.raw, written };
}

/** The script of one range of make text, as a shell gets it after make. */
function rangeScript(whole: MakeText, range: Span): EmbeddedScript {
  const make = rangesMakeText(whole, [range]);
  const builder = new EmbeddedScriptBuilder(make.text, range.start, make.holes);
  appendMakeText(builder, make, range);
  return builder.build("line");
}

/** The simple commands of some ranges of make text, each word placed in the make text. */
export function makeCommands(whole: MakeText, ranges: readonly Span[]): ShellCommand[] {
  return ranges.flatMap((range) => {
    const script = rangeScript(whole, range);
    const holes = script.holes.map((hole) => hole.span);
    return findInvocations(script.text, holes)
      .invocations.filter((invocation) => invocation.words.length > 0)
      .map((invocation) => invocation.words.map((word) => placedWord(script, whole.text, word)));
  });
}
