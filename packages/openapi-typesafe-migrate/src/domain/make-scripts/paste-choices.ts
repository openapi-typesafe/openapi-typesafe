import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedScript, Hole, StubFlow } from "../source/embedded-script.js";
import { type SourceMap, sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";
import { PasteSizes } from "./paste-sizes.js";
import type { SharedPipelines, UseStub } from "./shared-lists.js";

/**
 * Which values make pastes into a script (pasted-values.ts), and within which bounds. A
 * reference is pasted when the tool knows each value it may have (make-variables.ts `valuesAt`:
 * one, or one per branch of the conditionals that set it) and one of them writes shell syntax:
 * a quote, an operator, a bracket, a line break, a backslash, a comment or a reserved word,
 * which change how the shell splits the line around it. Values of plain words split as a
 * variable does, so the reference stays a hole, read as one.
 *
 * The work stays linear (ADR-048, step 5 review rounds 3 and 4): each value is read once as a
 * shared node (value-nodes.ts), and a use pastes its first and last pipelines, not those in
 * between, which are read once for all uses (shared-lists.ts). What a use pastes in full is
 * bounded per use (one reference), never per recipe or file: at most `MAX_PASTED_TEXT`
 * characters and `MAX_PASTE_DEPTH` values deep. A reference past either stays a hole and its
 * place is named in `unpasted`, which gives a step there (make-deep-pastes.ts), never silence.
 */

/** How many references deep a value is pasted, as make-programs.ts follows program words. */
export const MAX_PASTE_DEPTH = 16;
/**
 * How much text one use (a reference of a script, or of a value) may paste in full. A use
 * pastes the first and last pipelines of a shared value, so only a value of one long pipeline,
 * or a value whose pipelines are not shared (shared-lists.ts), pastes all its text: real
 * Makefiles paste a few hundred characters at a use, far below it. The bound keeps the work of
 * a file with many such uses linear: at most this much per use.
 */
export const MAX_PASTED_TEXT = 64 * 1024;

/** The characters that make the shell read a value as more than plain words. */
const SHELL_SYNTAX_RE = /["'`\\;&|<>(){}\n#]/;
/** The reserved words that open or close a compound command (POSIX 2.4). */
const RESERVED_WORD_RE =
  /(?:^|[ \t])(?:if|then|else|elif|fi|do|done|case|esac|while|until|for|in|!)(?=$|[ \t])/;

/** Whether a value, outside its own make references, writes shell syntax (above). */
function isShellSyntax(make: MakeText, ranges: readonly Span[]): boolean {
  return ranges.some((range) => {
    let plain = "";
    for (let at = range.start; at < range.end; at++) {
      const hole = make.holeAt.get(at);
      if (hole !== undefined && hole.span.end <= range.end) {
        plain += " ";
        at = hole.span.end - 1;
      } else {
        plain += make.text[at];
      }
    }
    return SHELL_SYNTAX_RE.test(plain) || RESERVED_WORD_RE.test(plain);
  });
}

/** What pastes values: the joined text, its make text and its variables. */
export interface ValuePaster {
  readonly make: MakeText;
  readonly words: MakeWordVariables;
  /** Whether each value, by the start of its first range, writes shell syntax: read once. */
  readonly syntax: Map<number, boolean>;
  readonly sizes: PasteSizes;
  /** Each value read as a node, by its ranges; `OPEN` while it is read (a value in itself). */
  readonly nodes: Map<string, ValueNode | typeof OPEN>;
  /** The joined offsets of the references not pasted for their size or depth (above). */
  readonly unpasted: number[];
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
export const valuePaster = (make: MakeText, words: MakeWordVariables): ValuePaster => ({
  make,
  words,
  syntax: new Map(),
  sizes: new PasteSizes(make, words),
  nodes: new Map(),
  unpasted: [],
});

/** Whether a value writes shell syntax, read once per value of the file (above). */
function isPastedSyntax(paster: ValuePaster, ranges: readonly Span[]): boolean {
  const key = ranges[0]?.start ?? -1;
  const known = paster.syntax.get(key);
  if (known !== undefined) {
    return known;
  }
  const found = isShellSyntax(paster.make, ranges);
  paster.syntax.set(key, found);
  return found;
}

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
    if (values === undefined || !values.some((ranges) => isPastedSyntax(paster, ranges))) {
      return undefined;
    }
    return values;
  });
}
