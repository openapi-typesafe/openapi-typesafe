import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedScript, Hole } from "../source/embedded-script.js";
import { DerivedTextBuilder, type MapRun, sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";
import { isEscapeAt, PasteSizes, referenceAt } from "./paste-sizes.js";

/**
 * Make pastes the value of each reference into a recipe line before the shell reads it (GNU make
 * 4.4, expand.c `variable_expand_string`): `GEN = sh -c 'npx openapi-typescript` and the line
 * `$(GEN) a.yaml -it'` give the shell `sh -c 'npx openapi-typescript a.yaml -it'`. The text the
 * shell reads is derived (ADR-048): the pieces of the line map to the line, the pieces of a
 * value to its assignment, so the shared lexer and parser read it once, a word that one piece
 * writes is renamed there, and a word that pieces of both write gets a step
 * (embedded-findings.ts `placedFinding`).
 *
 * A reference is pasted only when the tool knows its value for certain (make-variables.ts
 * `valueAt`) and the value writes shell syntax: a quote, an operator, a bracket, a line break, a
 * backslash, a comment or a reserved word, which change how the shell splits the line around it.
 * A value of plain words splits the same as a variable, so it stays a hole, read as one: a word
 * of a value that other commands share is then named by a step, not renamed for all of them.
 * The references of a pasted value are all pasted where the tool knows them. Any other
 * reference stays a hole. A value's own
 * references are pasted as make expands them, up to `MAX_PASTE_DEPTH` deep and never into
 * themselves; in a value, `$$` is one `$` and `\#` one `#`, as make stores them.
 *
 * The work stays linear (ADR-048, step 5 review round 2): all pasted text of a joined file
 * together is at most `PASTE_SIZE_FACTOR` times the file, and a value nests at most
 * `MAX_PASTE_DEPTH` values deep. A reference past either is not pasted: it stays a hole and
 * its place is named in `unpasted`, which gives a step there (make-large-pastes.ts), never
 * silence. Its size is known before it is pasted (paste-sizes.ts), so nothing past the bound is
 * built: `V2 = $(V1) ; $(V1)` fifteen levels deep would be 2^15 copies of V0.
 */

/** How many references deep a value is pasted, as make-programs.ts follows program words. */
const MAX_PASTE_DEPTH = 16;
/**
 * How many times the joined text all pasted text may be. Real Makefiles paste a few short
 * values of shell syntax a few times each, far below it; past it make builds text that grows
 * faster than the file (doubling values, a long value on each of many lines).
 */
const PASTE_SIZE_FACTOR = 16;
const ESCAPE_WIDTH = 2;
const VALUE_JOIN = " ";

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
  /** How much more text may be pasted into this joined text (`PASTE_SIZE_FACTOR`). */
  remaining: number;
  /** The joined offsets of the references not pasted for their size or depth (above). */
  readonly unpasted: number[];
}

/** What pastes the values of the joined text whose make text is `make`. */
export const valuePaster = (make: MakeText, words: MakeWordVariables): ValuePaster => ({
  make,
  words,
  syntax: new Map(),
  sizes: new PasteSizes(make, words),
  remaining: PASTE_SIZE_FACTOR * make.text.length,
  unpasted: [],
});

/**
 * Whether a value fits the bounds of the paste (above): if it does, its size is taken from what
 * may still be pasted; if not, its reference at `offset` is named in `unpasted`.
 */
function fitsPaste(paster: ValuePaster, ranges: readonly Span[], offset: number): boolean {
  const { length, depth } = paster.sizes.sizeOf(ranges);
  if (depth > MAX_PASTE_DEPTH || length > paster.remaining) {
    paster.unpasted.push(offset);
    return false;
  }
  paster.remaining -= length;
  return true;
}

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

/** A script being derived from a script whose map points into the joined text. */
class PastedText {
  readonly builder: DerivedTextBuilder;
  readonly holes: Hole[] = [];
  readonly seams: number[] = [];
  private run = 0;

  readonly paster: ValuePaster;
  readonly script: EmbeddedScript;

  constructor(paster: ValuePaster, script: EmbeddedScript) {
    this.paster = paster;
    this.script = script;
    this.builder = new DerivedTextBuilder(paster.make.text, sourceOffset(script.map, 0));
  }

  /**
   * Appends the script's text from `start` to `end` with the place of each character in the
   * joined text: the runs of the script's map, walked once in order, so the work stays linear.
   */
  copyScript(start: number, end: number): void {
    const { runs } = this.script.map;
    let at = start;
    while (at < end) {
      while (this.run < runs.length - 1 && (runs[this.run + 1] as MapRun).derived <= at) {
        this.run += 1;
      }
      const run = runs[this.run] as MapRun;
      const runEnd = Math.min(end, run.derived + run.length);
      if (run.sourceLength === undefined) {
        const from = run.source + at - run.derived;
        this.builder.copy(from, from + runEnd - at);
      } else {
        this.builder.write(this.script.text[at] ?? "", run.source, run.sourceLength);
      }
      at = Math.max(runEnd, at + 1);
    }
  }

  /** Appends a hole that stays: its text as the script writes it, and the hole itself. */
  keepScriptHole(hole: Hole): void {
    const start = this.builder.length;
    this.copyScript(hole.span.start, hole.span.end);
    this.holes.push({ kind: hole.kind, span: { start, end: this.builder.length } });
  }

  /** Appends a hole of the joined text that stays (a value's own reference). */
  keepJoinedHole(span: Span): void {
    const start = this.builder.length;
    this.builder.copy(span.start, span.end);
    this.holes.push({ kind: "make-reference", span: { start, end: this.builder.length } });
  }
}

/**
 * The value ranges of a reference of the script, written as `written` at `offset` of the
 * joined text, if it is pasted: a known value of shell syntax within the bounds.
 */
function pastedScriptValue(
  paster: ValuePaster,
  written: string,
  offset: number,
): readonly Span[] | undefined {
  const value = paster.words.valueAt(written, offset);
  if (value === undefined || !isPastedSyntax(paster, value)) {
    return undefined;
  }
  return fitsPaste(paster, value, offset) ? value : undefined;
}

/**
 * The value ranges of a pasted value's own reference, if known. Every known one is pasted, as the
 * shell reads the value as text; its size and depth were counted with the value it is in. The
 * guard against a name inside itself only keeps a value make refuses from being pasted forever.
 */
function pastedValue(
  text: PastedText,
  written: string,
  offset: number,
  visiting: ReadonlySet<string>,
): readonly Span[] | undefined {
  return visiting.size >= MAX_PASTE_DEPTH || visiting.has(written)
    ? undefined
    : text.paster.words.valueAt(written, offset);
}

/** Appends the ranges of a value, joined with a space as make joins appended parts. */
function appendValue(text: PastedText, ranges: readonly Span[], visiting: ReadonlySet<string>) {
  ranges.forEach((range, index) => {
    if (index > 0) {
      text.builder.write(VALUE_JOIN, range.start);
    }
    appendValueRange(text, range, visiting);
  });
}

/** Appends one range of a value as make pastes it: `$$`, `\#` and its references expanded. */
function appendValueRange(text: PastedText, range: Span, visiting: ReadonlySet<string>): void {
  text.seams.push(text.builder.length);
  appendValueText(text, range, visiting);
  text.seams.push(text.builder.length);
}

/** Appends the text of one range of a value (above). */
function appendValueText(text: PastedText, range: Span, visiting: ReadonlySet<string>): void {
  const source = text.paster.make.text;
  let copied = range.start;
  for (let at = range.start; at < range.end; at++) {
    const reference = referenceAt(text.paster.make, range, at);
    if (reference === undefined && !isEscapeAt(source, at)) {
      continue;
    }
    text.builder.copy(copied, at);
    if (reference === undefined) {
      text.builder.write(source[at + 1] as string, at, ESCAPE_WIDTH);
      copied = at + ESCAPE_WIDTH;
    } else {
      appendReference(text, reference, visiting);
      copied = reference.end;
    }
    at = copied - 1;
  }
  text.builder.copy(copied, range.end);
}

/** Appends a value's own reference: its value pasted, or the reference as a hole. */
function appendReference(text: PastedText, span: Span, visiting: ReadonlySet<string>): void {
  const written = text.paster.make.text.slice(span.start, span.end);
  const value = pastedValue(text, written, span.start, visiting);
  if (value === undefined) {
    text.keepJoinedHole(span);
  } else {
    appendValue(text, value, new Set([...visiting, written]));
  }
}

/**
 * The script that the shell reads once make has pasted the values it knows into `script`, whose
 * map points into the joined text; the script itself when it has no make reference. The map of
 * the result points into the joined text too.
 */
export function pastedScript(paster: ValuePaster, script: EmbeddedScript): EmbeddedScript {
  const references = script.holes.filter((hole) => hole.kind === "make-reference");
  if (references.length === 0) {
    return script;
  }
  const text = new PastedText(paster, script);
  let copied = 0;
  for (const hole of script.holes) {
    text.copyScript(copied, hole.span.start);
    const written = script.text.slice(hole.span.start, hole.span.end);
    const offset = sourceOffset(script.map, hole.span.start);
    const value =
      hole.kind === "make-reference" ? pastedScriptValue(paster, written, offset) : undefined;
    if (value === undefined) {
      text.keepScriptHole(hole);
    } else {
      appendValue(text, value, new Set([written]));
    }
    copied = hole.span.end;
  }
  text.copyScript(copied, script.text.length);
  const { text: derived, map } = text.builder.build();
  return { ...script, text: derived, map, holes: text.holes, seams: text.seams };
}
