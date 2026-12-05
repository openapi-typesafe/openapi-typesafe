import { MigrationBugError } from "../migration-bug.js";
import type { Span } from "../source/span.js";
import { codeStep, endWord, extendWord } from "./code-frame.js";
import type { PendingHeredoc } from "./heredoc-lines.js";
import { quotedStep } from "./quoted-frames.js";
import { type CodeFrame, codeFrame, type Scanner } from "./scanner.js";
import { OPENER, StructureIndex } from "./structure-index.js";

/**
 * Pass 1 of the shell lexer (ADR-048): one scan from left to right with one stack of frames
 * (code, double quotes, single quotes, ANSI-C quotes, backquotes, `${…}`, `$((…))`, comments)
 * that records, for each opener, where its piece ends. Every step reads at least one character
 * and never goes back, so the work is linear in the text whatever nests or stays unclosed. An
 * opener that nothing closes runs to the end of the scan, as the shell reads to the end of its
 * input looking for the close and runs none of it.
 */

/** What a scan reads: a span of a text, and the holes in it that another tool fills. */
export interface ScanInput {
  readonly text: string;
  /** The span scanned; the whole text by default. */
  readonly span?: Span;
  /** Spans that another tool fills before the shell reads the text, in order, not overlapping. */
  readonly holes?: readonly Span[];
  /** Whether the span is the body of an unquoted here-document, not commands. */
  readonly isHeredocBody?: boolean;
}

/** Checks that the holes are in order, apart, and inside the scanned span. */
function checkHoles(holes: readonly Span[], span: Span): void {
  let previousEnd = span.start;
  for (const hole of holes) {
    if (hole.start < previousEnd || hole.end > span.end || hole.end <= hole.start) {
      throw new MigrationBugError(
        `holes overlap or leave the text at [${hole.start}, ${hole.end})`,
      );
    }
    previousEnd = hole.end;
  }
}

/** Records a hole in the index, as an opaque piece. */
function recordHole(scanner: Scanner, hole: Span): void {
  scanner.index.record(hole.start, OPENER.HOLE);
  scanner.index.close(hole.start, hole.end);
}

/**
 * Records the holes from `next` on that start inside a piece the scan jumped over (a
 * here-document body), as parts of that piece. The index of the first hole still ahead.
 */
function recordJumpedHoles(scanner: Scanner, holes: readonly Span[], next: number): number {
  let ahead = next;
  for (let hole = holes[ahead]; hole !== undefined && hole.start < scanner.pos; ) {
    recordHole(scanner, hole);
    ahead++;
    hole = holes[ahead];
  }
  return ahead;
}

/** Reads the hole at the scan's place: it is part of the word or quotes around it. */
function readHole(scanner: Scanner, hole: Span): void {
  const frame = scanner.stack.at(-1);
  if (frame?.type === "code") {
    extendWord(frame, hole.start, false);
  }
  recordHole(scanner, hole);
  scanner.pos = hole.end;
}

/** The structure index of a shell text (structure-index.ts). */
export const scanStructure = (input: ScanInput): StructureIndex => scanned(input).index;

/**
 * The here-documents that a line opens, in order: their bodies follow its line break, as a
 * Dockerfile `RUN <<EOF` gives them (dockerfile-instructions.ts). The scan of the line is the
 * one the lexer makes, so the delimiters are the words it reads.
 */
export function lineHeredocs(line: string): readonly PendingHeredoc[] {
  const scanner = scanned({ text: line });
  const frames = scanner.stack.filter((frame): frame is CodeFrame => frame.type === "code");
  const innermost = frames.at(-1);
  if (innermost !== undefined) {
    endWord(scanner, innermost);
  }
  return frames.flatMap((frame) => frame.pending);
}

/** The scan of a shell text, with the frames still open at its end. */
function scanned(input: ScanInput): Scanner {
  const span = input.span ?? { start: 0, end: input.text.length };
  const holes = input.holes ?? [];
  checkHoles(holes, span);
  const scanner: Scanner = {
    text: input.text,
    end: span.end,
    stop: span.end,
    pos: span.start,
    stack: input.isHeredocBody
      ? [codeFrame(-1, false), { type: "heredoc", opener: -1 }]
      : [codeFrame(-1, false)],
    index: new StructureIndex(input.text, span.start, span.end),
  };
  let nextHole = 0;
  while (scanner.pos < scanner.end) {
    nextHole = recordJumpedHoles(scanner, holes, nextHole);
    const hole = holes[nextHole];
    scanner.stop = Math.min(scanner.end, hole?.start ?? scanner.end);
    const frame = scanner.stack.at(-1) ?? codeFrame(-1, false);
    if (hole?.start === scanner.pos) {
      readHole(scanner, hole);
    } else if (frame.type === "code") {
      codeStep(scanner, frame);
    } else {
      quotedStep(scanner, frame);
    }
  }
  recordJumpedHoles(scanner, holes, nextHole);
  // An open comment runs to the scan's end like any open piece; nothing reads whether it closed.
  return scanner;
}
