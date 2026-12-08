import type { UncertainCause } from "../make-line-types.js";
import type { UseReading } from "../make-use-words.js";
import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedScript, Hole, StubFlow } from "../source/embedded-script.js";
import { type SourceMap, sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";
import { PasteSizes } from "./paste-sizes.js";
import type { SharedPipelines, UseStub } from "./shared-lists.js";

/**
 * Which values make pastes into a script (pasted-values.ts), and within which bound. A
 * reference is pasted when the tool knows each value it may have (make-variables.ts `valuesAt`:
 * one, or one per branch of the conditionals that set it) and one of them writes shell syntax,
 * itself or through a value it pastes (paste-sizes.ts): a quote, an operator, a bracket, a line
 * break, a backslash, a comment or a reserved word, which change how the shell splits the line
 * around it. Values of plain words split as a variable does, so the reference stays a hole,
 * read as one.
 *
 * The work stays linear (ADR-048, step 5 review rounds 3 and 4): each value is read once as a
 * shared node (value-nodes.ts), and a use pastes its first and last pipelines, not those in
 * between, which are read once for all uses (shared-lists.ts). What a use pastes in full is
 * bounded per use (one reference), never per recipe or file: at most `MAX_PASTED_TEXT`
 * characters. A chain of values of any depth is pasted, each value read once; a value that
 * pastes itself, which make refuses to expand, or a reference past the bound stays a hole and
 * its place is named in `unpasted`, which gives a step there (make-deep-pastes.ts), never
 * silence.
 */
/**
 * How much text one use (a reference of a script, or of a value) may paste in full. A use
 * pastes the first and last pipelines of a shared value, so only a value of one long pipeline,
 * or a value whose pipelines are not shared (shared-lists.ts), pastes all its text: real
 * Makefiles paste a few hundred characters at a use, far below it. The bound keeps the work of
 * a file with many such uses linear: at most this much per use.
 */
export const MAX_PASTED_TEXT = 64 * 1024;
const CONDITIONAL_CAUSE = "conditional-value";

/**
 * A reference that is not pasted, at its joined offset: past the bounds of one use, or with a
 * value per branch of a conditional nested in what it pastes (paste-sizes.ts `isBranched`).
 */
export interface UnpastedReference {
  readonly offset: number;
  readonly cause: Extract<UncertainCause, "deep-paste" | "conditional-value">;
}

/** What pastes values: the joined text, its make text and its variables. */
export interface ValuePaster {
  readonly make: MakeText;
  readonly words: MakeWordVariables;
  /** The size and syntax of each value, read once. */
  readonly sizes: PasteSizes;
  /** Each value read as a node, by its ranges; `OPEN` while it is read (a value in itself). */
  readonly nodes: Map<string, ValueNode | typeof OPEN>;
  /** The references not pasted (above), shared by the pasters of all uses. */
  readonly unpasted: UnpastedReference[];
  /** The paster of a script at a joined offset: of the values make reads there (make-use-words). */
  readonly at: (offset: number) => ValuePaster;
}

/** Names a reference as not pasted, once. */
export function markUnpasted(paster: ValuePaster, unpasted: UnpastedReference): void {
  if (!paster.unpasted.some(({ offset }) => offset === unpasted.offset)) {
    paster.unpasted.push(unpasted);
  }
}

/** A node with pipelines that its uses share. */
export interface SharedNode extends ValueNode {
  readonly shared: SharedPipelines;
}

/** Whether a node has pipelines that its uses share. */
export const isSharedNode = (node: ValueNode): node is SharedNode => node.shared !== undefined;

/** The mark of a value whose node is being read: a reference to it is a value in itself. */
export const OPEN = "open";

/**
 * A value read once (value-nodes.ts): its text with its own references pasted, mapped to the
 * joined text, and the pipelines that every use shares, if any.
 */
export interface ValueNode {
  readonly text: string;
  readonly map: SourceMap;
  readonly holes: readonly Hole[];
  readonly seams: readonly number[];
  /** The stubs of the shared values it pastes (shared-lists.ts `STUB`). */
  readonly stubs: readonly UseStub[];
  /** What the shared pipelines of those stubs do to the data its text touches. */
  readonly flows: readonly StubFlow[];
  readonly shared: SharedPipelines | undefined;
  /** The nodes whose shared pipelines this text leaves out, to be read on their own. */
  readonly bodies: ReadonlySet<SharedNode>;
  /** The script of the shared pipelines, by the mode and dialect of the script that reads it. */
  readonly bodyScripts: Map<string, EmbeddedScript>;
}

/** What pastes the values of the joined text whose make text is `make`. */
export function valuePaster(
  make: MakeText,
  words: MakeWordVariables,
  readingAt?: (offset: number) => UseReading,
): ValuePaster {
  const unpasted: UnpastedReference[] = [];
  const byKey = new Map<string, ValuePaster>();
  const pasterOf = (own: MakeWordVariables): ValuePaster => {
    const sizes = new PasteSizes(make, own);
    return { make, words: own, sizes, nodes: new Map(), unpasted, at };
  };
  const root = pasterOf(words);
  function at(offset: number): ValuePaster {
    const reading = readingAt?.(offset);
    if (reading === undefined) {
      return root;
    }
    const known = byKey.get(reading.key) ?? pasterOf(reading.words);
    byKey.set(reading.key, known);
    return known;
  }
  return root;
}

/** Whether a value writes shell syntax, itself or through what it pastes (above). */
const isPastedSyntax = (paster: ValuePaster, ranges: readonly Span[]): boolean =>
  paster.sizes.sizeOf(ranges).isSyntax;

/** The values a hole of a script is pasted with, one per branch, or undefined if it stays. */
export type HoleValues = readonly (readonly Span[])[] | undefined;

/** The values each hole of a script is pasted with (above), by the index of the hole. */
export function scriptChoices(paster: ValuePaster, script: EmbeddedScript): HoleValues[] {
  return script.holes.map((hole): HoleValues => {
    if (hole.kind !== "make-reference") {
      return undefined;
    }
    const written = script.text.slice(hole.span.start, hole.span.end);
    const offset = sourceOffset(script.map, hole.span.start);
    const values = paster.words.valuesAt(written, offset);
    if (values?.some((ranges) => paster.sizes.sizeOf(ranges).isBranched)) {
      markUnpasted(paster, { offset, cause: CONDITIONAL_CAUSE });
      return undefined;
    }
    if (values === undefined || !values.some((ranges) => isPastedSyntax(paster, ranges))) {
      return undefined;
    }
    return values;
  });
}
