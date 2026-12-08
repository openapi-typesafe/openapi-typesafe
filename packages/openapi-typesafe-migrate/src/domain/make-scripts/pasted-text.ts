import type { Hole, StubFlow } from "../source/embedded-script.js";
import {
  DerivedTextBuilder,
  type MapRun,
  type SourceMap,
  sourceOffset,
} from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  MAX_PASTED_TEXT,
  markUnpasted,
  type SharedNode,
  type ValueNode,
  type ValuePaster,
} from "./paste-choices.js";
import { STUB, type UseStub } from "./shared-lists.js";

const DEEP_PASTE = "deep-paste";

/**
 * A text being built by pasting make values (pasted-values.ts, value-nodes.ts): the derived
 * text with its map into the joined text, its holes, its seams (where pasted text starts and
 * ends), the stubs of the shared values it pastes, by the reference that pasted them, and what
 * it may still paste in full (`MAX_PASTED_TEXT`, per use).
 */

/** A derived text that pieces are copied from: a script, or the text of a value node. */
export interface DerivedPiece {
  readonly text: string;
  readonly map: SourceMap;
}

/** A stub in the text, what its shared pipelines do to data, and its reference. */
export interface PastedStub extends UseStub {
  readonly reference: number;
}

/** The index of the last run of `runs` that starts at or before `offset`. */
function runIndexAt(runs: readonly MapRun[], offset: number): number {
  let [low, high] = [0, runs.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((runs[middle] as MapRun).derived <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/**
 * Appends the text of `from` from `start` to `end` with the place of each character in the
 * joined text: its runs, from the one that holds `start`, walked in order. A run whose text is
 * not the joined text it maps to (a space make joins parts with, the `$` of `$$`) is written, not
 * copied, so the text stays what make pastes.
 */
export function copyRuns(text: PastedText, from: DerivedPiece, start: number, end: number): void {
  const { builder } = text;
  const source = text.paster.make.text;
  const { runs } = from.map;
  let index = runIndexAt(runs, start);
  for (let at = start; at < end; ) {
    while (index < runs.length - 1 && (runs[index + 1] as MapRun).derived <= at) {
      index += 1;
    }
    const run = runs[index] as MapRun;
    const runEnd = Math.min(end, run.derived + run.length);
    const sourceStart = run.source + at - run.derived;
    const isCopy =
      run.sourceLength === undefined &&
      source.slice(sourceStart, sourceStart + runEnd - at) === from.text.slice(at, runEnd);
    if (isCopy) {
      builder.copy(sourceStart, sourceStart + runEnd - at);
    } else if (run.sourceLength === undefined) {
      for (let char = at; char < runEnd; char++) {
        builder.write(from.text[char] ?? "", run.source + char - run.derived);
      }
    } else {
      builder.write(from.text[at] ?? "", run.source, run.sourceLength);
    }
    at = Math.max(runEnd, at + 1);
  }
}

const isWithin = (span: Span, start: number, end: number): boolean =>
  span.start >= start && span.end <= end;

/** A text being built by pasting values (above). */
export class PastedText {
  readonly builder: DerivedTextBuilder;
  readonly holes: Hole[] = [];
  readonly seams: number[] = [];
  readonly stubs: PastedStub[] = [];
  /** What the shared pipelines of held stubs do to the data the text touches. */
  readonly flows: StubFlow[] = [];
  readonly bodies = new Set<SharedNode>();
  /** The ranges of the values of the make references kept as holes (`heldRanges`). */
  readonly held: Span[] = [];
  readonly paster: ValuePaster;
  /** How many references of its own the text has pasted or kept: the index of the next. */
  references = 0;
  /** How much more the text may paste (`MAX_PASTED_TEXT`). */
  budget = MAX_PASTED_TEXT;

  constructor(paster: ValuePaster, start: number) {
    this.paster = paster;
    this.builder = new DerivedTextBuilder(paster.make.text, start);
  }

  /** Appends a piece of a node's text with its holes, seams and stubs, for `reference`. */
  copyNode(node: ValueNode, start: number, end: number, reference: number): void {
    const shift = this.builder.length - start;
    copyRuns(this, node, start, end);
    for (const hole of node.holes) {
      if (isWithin(hole.span, start, end)) {
        const span = { start: hole.span.start + shift, end: hole.span.end + shift };
        this.holes.push({ kind: hole.kind, span });
      }
    }
    for (const seam of node.seams) {
      if (seam >= start && seam <= end) {
        this.seams.push(seam + shift);
      }
    }
    for (const stub of node.stubs) {
      if (stub.at >= start && stub.at < end) {
        this.stubs.push({ ...stub, at: stub.at + shift, reference });
      }
    }
  }

  /** Appends the stub of a shared value, placed where its shared pipelines start. */
  writeStub(node: SharedNode, reference: number): void {
    this.stubs.push({ at: this.builder.length, flow: node.shared.flow, reference });
    this.builder.write(STUB, sourceOffset(node.map, node.shared.span.start));
  }

  /**
   * Appends a piece of a node's text as a script of its own reads it (value-nodes.ts
   * `bodyScript`): with what the shared pipelines of its stubs do to the data it touches.
   */
  copyBody(node: ValueNode, start: number, end: number): void {
    const shift = this.builder.length - start;
    this.copyNode(node, start, end, 0);
    for (const flow of node.flows) {
      if (flow.at >= start && flow.at < end) {
        this.flows.push({ ...flow, at: flow.at + shift });
      }
    }
  }

  /** Appends a reference of the joined text that stays a hole. */
  keepJoinedHole(span: Span): void {
    const start = this.builder.length;
    this.builder.copy(span.start, span.end);
    this.holes.push({ kind: "make-reference", span: { start, end: this.builder.length } });
  }

  /** The joined offset of a reference not pasted for its size or depth, named once. */
  unpasted(offset: number): void {
    markUnpasted(this.paster, { offset, cause: DEEP_PASTE });
  }
}
