import type { Finding, Locate } from "../argument-findings.js";
import { namesOriginalPackage } from "../package-names.js";
import { holesWithin, placeOf, type ScriptSpan } from "../shell-invocations/script-text.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { Span } from "../source/span.js";
import { wholeWordSpan } from "./step-words.js";

/**
 * The steps of text that reaches a second shell (ADR-048). A modelled text's step names the
 * whole Source words its word is made of, from the opening quote on. Unread text is never
 * silence: each of its words whose Source text names an old package, in a glued piece too
 * (`openapi-typescript%s`, `npx\x20openapi-typescript`), gets a step. A Source word gets one
 * step, whichever text reaches it.
 */

/** How a step is placed: the report's place of an offset, and the Source. */
interface StepPlace {
  readonly locate: Locate;
  readonly source: string;
}

/** A step that names the Source at `span`. */
function stepAt(span: Span, place: StepPlace): Finding {
  const word = place.source.slice(span.start, span.end);
  const location = place.locate(span.start);
  return {
    offset: span.start,
    manualStep: { kind: "old-name-in-command", location, word },
    wordSpan: span,
  };
}

/** The steps of the words of one unread text that name an old package. */
function writerSteps(writer: ScriptSpan, place: StepPlace): Finding[] {
  const { script, local } = writer;
  const lexed = lexShell({ text: script.text, span: local, holes: holesWithin(script, local) });
  return lexed.tokens.flatMap((token) => {
    if (token.kind !== "word") {
      return [];
    }
    const span = wholeWordSpan(place.source, placeOf(script, token.span));
    const isNaming = namesOriginalPackage(place.source.slice(span.start, span.end));
    return isNaming ? [stepAt(span, place)] : [];
  });
}

/** The steps of unread texts that reach a second shell. */
export const writerFindings = (
  writers: readonly ScriptSpan[],
  locate: Locate,
  source: string,
): Finding[] => writers.flatMap((writer) => writerSteps(writer, { locate, source }));

/** The index of the first span, sorted by start and not overlapping, that ends after `at`. */
function firstEndingAfter(spans: readonly Span[], at: number): number {
  let [low, high] = [0, spans.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle] as Span).end <= at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * The spans that no other span holds, sorted: a word inside a word's substitution
 * (`/opt/bin/$(echo b)x`) is named by the word that holds it, so the spans do not overlap.
 */
function outermostSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].sort((left, right) => left.start - right.start || right.end - left.end);
  const outer: Span[] = [];
  for (const span of sorted) {
    if (span.end > (outer.at(-1)?.end ?? -1)) {
      outer.push(span);
    }
  }
  return outer;
}

/**
 * The steps of modelled texts, each naming the whole Source words that write its word: a word
 * of `echo`'s output that the Source writes as `'openapi-typescript'\$V` is named so.
 */
export function anchoredFindings(
  findings: readonly Finding[],
  anchors: readonly Span[],
  place: StepPlace,
): Finding[] {
  const sorted = outermostSpans(anchors);
  return findings.map((finding) => {
    const { wordSpan } = finding;
    if (wordSpan === undefined) {
      return finding;
    }
    const over: Span[] = [];
    for (let index = firstEndingAfter(sorted, wordSpan.start); index < sorted.length; index++) {
      const anchor = sorted[index] as Span;
      if (anchor.start >= wordSpan.end) {
        break;
      }
      over.push(anchor);
    }
    const [first, last] = [over[0], over.at(-1)];
    return first === undefined || last === undefined
      ? finding
      : stepAt({ start: first.start, end: last.end }, place);
  });
}

/** The Source span a finding names or edits. */
const spanOf = (finding: Finding): Span =>
  finding.wordSpan ?? finding.edit ?? { start: finding.offset, end: finding.offset + 1 };

/**
 * The findings of `extra` on Source words that no finding of `decided` names, nor an earlier
 * one of `extra`: each Source word gets one finding.
 */
export function freshFindings(decided: readonly Finding[], extra: readonly Finding[]): Finding[] {
  const spans = decided.map(spanOf).sort((left, right) => left.start - right.start);
  const maxEnds: number[] = [];
  for (const span of spans) {
    maxEnds.push(Math.max(span.end, maxEnds.at(-1) ?? 0));
  }
  const isDecided = (span: Span): boolean => {
    const before = firstStartingAt(spans, span.end) - 1;
    return before >= 0 && (maxEnds[before] as number) > span.start;
  };
  const kept: Finding[] = [];
  let keptEnd = -1;
  const sorted = [...extra].sort((left, right) => spanOf(left).start - spanOf(right).start);
  for (const finding of sorted) {
    const span = spanOf(finding);
    if (span.start >= keptEnd && !isDecided(span)) {
      kept.push(finding);
      keptEnd = span.end;
    }
  }
  return kept;
}

/** The index of the first span, sorted by start, that starts at `at` or after. */
function firstStartingAt(spans: readonly Span[], at: number): number {
  let [low, high] = [0, spans.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle] as Span).start < at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
