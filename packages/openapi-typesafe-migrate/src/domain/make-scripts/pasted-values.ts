import type { EmbeddedScript, Hole } from "../source/embedded-script.js";
import { DerivedTextBuilder, type MapRun, sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  type HoleValues,
  MAX_PASTE_DEPTH,
  scriptChoices,
  type ValuePaster,
} from "./paste-choices.js";
import { isEscapeAt, referenceAt } from "./paste-sizes.js";

/**
 * Make pastes the value of each reference into a recipe line before the shell reads it (GNU make
 * 4.4, expand.c `variable_expand_string`): `GEN = sh -c 'npx openapi-typescript` and the line
 * `$(GEN) a.yaml -it'` give the shell `sh -c 'npx openapi-typescript a.yaml -it'`. The text the
 * shell reads is derived (ADR-048): the pieces of the line map to the line, the pieces of a
 * value to its assignment, so the shared lexer and parser read it once, a word that one piece
 * writes is renamed there, and a word that pieces of both write gets a step
 * (embedded-findings.ts `placedFinding`).
 *
 * Which references are pasted, and the bounds that keep the work linear, are paste-choices.ts's.
 * A value of plain words stays a hole, read as one: a word of a value that other commands share
 * is then named by a step, not renamed for all of them. The references of a pasted value are
 * all pasted where the tool knows them, as make expands them, never into themselves; in a value,
 * `$$` is one `$` and `\#` one `#`, as make stores them.
 *
 * A reference with one value per branch of a conditional (`ifdef CI`) is pasted with each: the
 * script holds the first branch's, and `variants` one copy for each further branch of each such
 * reference, the others at their first. make-variant-findings.ts reads them all and keeps a
 * rename only where every copy that reads its text makes it.
 */

const ESCAPE_WIDTH = 2;
const VALUE_JOIN = " ";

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

/** The script with each hole pasted with the value `pick` chooses of its `choices`. */
function builtScript(
  paster: ValuePaster,
  script: EmbeddedScript,
  choices: readonly HoleValues[],
  pick: (hole: number) => number,
): EmbeddedScript {
  const text = new PastedText(paster, script);
  let copied = 0;
  script.holes.forEach((hole, index) => {
    text.copyScript(copied, hole.span.start);
    const value = choices[index]?.[pick(index)];
    if (value === undefined) {
      text.keepScriptHole(hole);
    } else {
      appendValue(text, value, new Set([script.text.slice(hole.span.start, hole.span.end)]));
    }
    copied = hole.span.end;
  });
  text.copyScript(copied, script.text.length);
  const { text: derived, map } = text.builder.build();
  return { ...script, text: derived, map, holes: text.holes, seams: text.seams };
}

/**
 * The script that the shell reads once make has pasted the values it knows into `script`, whose
 * map points into the joined text; the script itself when it has no make reference. The map of
 * the result points into the joined text too, and so do those of its `variants` (above).
 */
export function pastedScript(paster: ValuePaster, script: EmbeddedScript): EmbeddedScript {
  if (!script.holes.some((hole) => hole.kind === "make-reference")) {
    return script;
  }
  const choices = scriptChoices(paster, script);
  const base = builtScript(paster, script, choices, () => 0);
  const variants = choices.flatMap((values, hole) =>
    (values ?? []).slice(1).map((_, index) => {
      const pick = (at: number): number => (at === hole ? index + 1 : 0);
      return builtScript(paster, script, choices, pick);
    }),
  );
  return variants.length === 0 ? base : { ...base, variants };
}
