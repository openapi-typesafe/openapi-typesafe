import type { ShellWord } from "../shell-word-parts.js";
import { type EmbeddedScript, HOLE_STAND_IN } from "../source/embedded-script.js";
import { sourceRange } from "../source/source-map.js";
import type { Span } from "../source/span.js";

/**
 * The words of a script whose holes are written short (`EmbeddedScriptBuilder.writeHole`), with
 * the text of each hole in place of its stand-in: a word reads as if the hole were copied whole.
 * A nested make call is read on its own (make-expansions.ts), so the script that holds it as a
 * hole does not read its text again, and a deep nest of calls is read in linear time.
 *
 * The holes are known by their places in the script (`Hole.isShort`), a side table: each
 * stand-in character of a word is a short hole there, or a character the Source writes itself,
 * which is kept (ADR-048, eighteenth review). Quote removal keeps the order of a word's
 * characters, so the stand-ins of its value are those of its text, in order.
 */

/**
 * What each stand-in character of the word at `span` of the script is, in order: the Source span
 * of its short hole, or undefined for a character the Source writes.
 */
function standIns(script: EmbeddedScript, span: Span): (Span | undefined)[] {
  const short = new Map(
    script.holes
      .filter((hole) => hole.isShort === true)
      .filter((hole) => hole.span.start >= span.start && hole.span.end <= span.end)
      .map((hole) => [hole.span.start, sourceRange(script.map, hole.span)]),
  );
  const found: (Span | undefined)[] = [];
  for (let at = span.start; at < span.end; at++) {
    if (script.text[at] === HOLE_STAND_IN) {
      found.push(short.get(at));
    }
  }
  return found;
}

/** `written` with each stand-in replaced in turn by its text; undefined if they differ. */
function filled(written: string, texts: readonly string[]): string | undefined {
  const parts = written.split(HOLE_STAND_IN);
  if (parts.length !== texts.length + 1) {
    return undefined;
  }
  return parts.map((part, index) => part + (texts[index] ?? "")).join("");
}

/** The offsets of each character of `raw` with each short hole widened to its characters. */
function widened(
  raw: string,
  offsets: readonly number[],
  holes: readonly (Span | undefined)[],
  isEnd: boolean,
) {
  const found: number[] = [];
  let next = 0;
  for (let index = 0; index < raw.length; index++) {
    const hole = raw[index] === HOLE_STAND_IN ? holes[next++] : undefined;
    if (hole === undefined) {
      found.push(offsets[index] ?? 0);
      continue;
    }
    for (let at = hole.start; at < hole.end; at++) {
      found.push(isEnd ? at + 1 : at);
    }
  }
  return found;
}

/**
 * A placed word of `script` (`word` is where the script writes it) with its holes' texts. A word
 * whose stand-ins do not match (quote removal took one) keeps the written text as its value:
 * the reader then sees what the Source writes.
 */
export function withHoleTexts(
  script: EmbeddedScript,
  text: string,
  word: Span,
  placed: ShellWord,
): ShellWord {
  const holes = standIns(script, word);
  if (!holes.some((hole) => hole !== undefined)) {
    return placed;
  }
  const texts = holes.map((hole) =>
    hole === undefined ? HOLE_STAND_IN : text.slice(hole.start, hole.end),
  );
  const value = filled(placed.value, texts);
  if (placed.written === undefined) {
    return { ...placed, value: value ?? placed.raw };
  }
  const raw = filled(placed.raw, texts) ?? placed.raw;
  const written = widened(placed.raw, placed.written, holes, false);
  const writtenEnds = widened(placed.raw, placed.writtenEnds ?? [], holes, true);
  return { ...placed, value: value ?? raw, raw, written, writtenEnds };
}
