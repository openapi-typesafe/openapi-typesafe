import { composeMaps, DerivedTextBuilder } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { escapeAt } from "./backslash-escapes.js";
import type { ExpandedText } from "./script-text.js";

/**
 * The text that `echo -e` or printf's `%b` writes: the escapes of the given ranges of a written
 * text decoded as bash decodes them (backslash-escapes.ts), and all text after a `\c` dropped.
 * The expansions of the first shell (holes) are copied as they are, and no escape reaches into
 * one, so a hole keeps its place in the decoded text.
 */

const BACKSLASH = "\\";
const NUL = "\u0000";

/** A decoded text being built: the builder, the holes placed in it, and whether it stopped. */
interface Decoding {
  readonly source: string;
  readonly builder: DerivedTextBuilder;
  readonly holes: Span[];
  isStopped: boolean;
}

/**
 * Decodes `start` to `end` of the text into the builder; false when an escape writes a
 * character the tool does not model (a NUL, or one outside the basic plane).
 */
function decodeRange(decoding: Decoding, start: number, end: number): boolean {
  const { builder } = decoding;
  // The range alone, so an escape reads no digit past it; offsets below are of the range.
  const range = decoding.source.slice(start, end);
  let copied = 0;
  for (let at = range.indexOf(BACKSLASH); at !== -1; at = range.indexOf(BACKSLASH, copied)) {
    const decodedEscape = escapeAt(range, at, "echo");
    builder.copy(start + copied, start + at);
    if (decodedEscape.isStop) {
      decoding.isStopped = true;
      return true;
    }
    if (decodedEscape.text === range.slice(at, decodedEscape.next)) {
      builder.copy(start + at, start + decodedEscape.next);
    } else if (decodedEscape.text === NUL || decodedEscape.text.length !== 1) {
      return false;
    } else {
      builder.write(decodedEscape.text, start + at, decodedEscape.next - at);
    }
    copied = decodedEscape.next;
  }
  builder.copy(start + copied, end);
  return true;
}

/** A piece of the written text: copied as it is, a hole, or decoded. */
interface Cut {
  readonly span: Span;
  readonly kind: "copy" | "hole" | "decode";
}

/**
 * Cuts the text into pieces in one pass: each hole a piece of its own, and the rest of each
 * decoded range decoded. Holes and ranges are sorted and apart from one another.
 */
function cutsOf(length: number, ranges: readonly Span[], holes: readonly Span[]): Cut[] {
  const cuts: Cut[] = [];
  let at = 0;
  let range = 0;
  const kindAt = (offset: number): Cut["kind"] => {
    while (range < ranges.length && (ranges[range] as Span).end <= offset) {
      range++;
    }
    const current = ranges[range];
    return current !== undefined && current.start <= offset ? "decode" : "copy";
  };
  const boundaries = [...ranges.flatMap(({ start, end }) => [start, end]), length];
  let hole = 0;
  for (const boundary of boundaries) {
    while (hole < holes.length && (holes[hole] as Span).end <= boundary) {
      const { start, end } = holes[hole] as Span;
      cuts.push(
        { span: { start: at, end: start }, kind: kindAt(at) },
        { span: { start, end }, kind: "hole" },
      );
      at = end;
      hole++;
    }
    cuts.push({ span: { start: at, end: boundary }, kind: kindAt(at) });
    at = boundary;
  }
  return cuts;
}

/**
 * The written text with the escapes of `ranges` (sorted, apart) decoded, or undefined when an
 * escape writes a character the tool does not model.
 */
export function decodedEscapes(
  written: ExpandedText,
  ranges: readonly Span[],
): ExpandedText | undefined {
  const { text, map } = written.derived;
  const decoding: Decoding = {
    source: text,
    builder: new DerivedTextBuilder(text, 0),
    holes: [],
    isStopped: false,
  };
  for (const { span, kind } of cutsOf(text.length, ranges, written.holes)) {
    if (decoding.isStopped) {
      break;
    }
    if (kind === "hole") {
      decoding.holes.push({
        start: decoding.builder.length,
        end: decoding.builder.length + span.end - span.start,
      });
    }
    if (kind !== "decode") {
      decoding.builder.copy(span.start, span.end);
    } else if (!decodeRange(decoding, span.start, span.end)) {
      return undefined;
    }
  }
  const decoded = decoding.builder.build();
  const derived = { text: decoded.text, map: composeMaps(map, decoded.map) };
  return { derived, holes: decoding.holes };
}
