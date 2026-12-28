import { logicalLines } from "../line-continuations.js";
import { appendAll } from "../list-append.js";
import type { EmbeddedScript, Hole, ScriptMode } from "../source/embedded-script.js";
import { composeMaps, identityMap, type SourceMap, sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  type HoleValues,
  MAX_PASTED_TEXT,
  markUnpasted,
  type SharedNode,
  scriptChoices,
  type ValuePaster,
} from "./paste-choices.js";
import { copyRuns, PastedText } from "./pasted-text.js";
import { appendValue, bodyScript, flatReferences, heldFlows } from "./value-nodes.js";

/**
 * Make pastes the value of each reference into a recipe line before the shell reads it (GNU make
 * 4.4, expand.c `variable_expand_string`): `GEN = sh -c 'npx openapi-typescript` and the line
 * `$(GEN) a.yaml -it'` give the shell `sh -c 'npx openapi-typescript a.yaml -it'`. The text the
 * shell reads is derived (ADR-048): the pieces of the line map to the line, the pieces of a
 * value to its assignment, so the shared lexer and parser read it, a word that one piece writes
 * is renamed there, and a word that pieces of both write gets a step
 * (embedded-findings.ts `placedFinding`).
 *
 * Which references are pasted is paste-choices.ts's; how a value is read once and pasted at
 * each use, value-nodes.ts's. A value of plain words stays a hole, read as one: a word of a
 * value that other commands share is then named by a step, not renamed for all of them. Only a
 * recipe line pastes the stub of a value's shared pipelines (`isShared`): the output of a
 * `$(shell)` call is text make reads again, and an uncertain line may not run at all, so they
 * paste each value whole, within the bound of one use.
 *
 * A reference with one value per branch of a conditional (`ifdef CI`) is pasted with each: the
 * script holds the first branch's, and `variants` one copy for each further branch of each such
 * reference, the others at their first. A copy is of the shell that reads the reference: its
 * logical line in `line` mode, as the reader reads a recipe, or the whole script.
 * make-variant-findings.ts reads them all and keeps a rename only where every copy that reads
 * its text makes it.
 */

/** How a script is pasted: its values, the branch of each, and the references pasted whole. */
interface Paste {
  readonly choices: readonly HoleValues[];
  readonly pick: (hole: number) => number;
  readonly flat: ReadonlySet<number> | "all";
}

const LINE_MODE: ScriptMode = "line";
const DEEP_PASTE = "deep-paste";

/** Appends a hole of the script that stays: its text as the script writes it, and the hole. */
function keepScriptHole(text: PastedText, script: EmbeddedScript, hole: Hole): void {
  const start = text.builder.length;
  copyRuns(text, script, hole.span.start, hole.span.end);
  text.holes.push({ kind: hole.kind, span: { start, end: text.builder.length } });
}

/** The ranges of each value a kept make reference of a script may have, where make reads it. */
function heldRanges(paster: ValuePaster, script: EmbeddedScript, hole: Hole): readonly Span[] {
  if (hole.kind !== "make-reference") {
    return [];
  }
  const written = script.text.slice(hole.span.start, hole.span.end);
  return paster.words.valuesAt(written, sourceOffset(script.map, hole.span.start))?.flat() ?? [];
}

/** The Source ranges of the pasted text `map` reads outside the script's own text. */
function pastedRanges(script: EmbeddedScript, map: SourceMap): Span[] {
  const start = sourceOffset(script.map, 0);
  const end = sourceOffset(script.map, script.text.length);
  return map.runs
    .filter((run) => run.source < start || run.source >= end)
    .map((run) => ({ start: run.source, end: run.source + (run.sourceLength ?? run.length) }));
}

/** The Source ranges of the shared pipelines that the stubs a script pastes stand for. */
function bodyRanges(bodies: ReadonlySet<SharedNode>): Span[] {
  return [...bodies].flatMap(({ map, shared }) =>
    map.runs
      .filter(
        (run) => run.derived < shared.span.end && run.derived + run.length > shared.span.start,
      )
      .map((run) => ({ start: run.source, end: run.source + (run.sourceLength ?? run.length) })),
  );
}

/** The text of a script with each hole pasted as `paste` says, each within its own bound. */
function pasteText(paster: ValuePaster, script: EmbeddedScript, paste: Paste): PastedText {
  const text = new PastedText(paster, sourceOffset(script.map, 0));
  let copied = 0;
  script.holes.forEach((hole, index) => {
    copyRuns(text, script, copied, hole.span.start);
    const value = paste.choices[index]?.[paste.pick(index)];
    const isFlat = paste.flat === "all" || paste.flat.has(index);
    const place = { offset: sourceOffset(script.map, hole.span.start), reference: index, isFlat };
    // Each reference is a use of its own: it may paste up to the bound, whatever others paste.
    text.budget = MAX_PASTED_TEXT;
    if (value === undefined || !appendValue(text, value, place)) {
      keepScriptHole(text, script, hole);
      appendAll(text.held, heldRanges(paster, script, hole));
    }
    copied = hole.span.end;
  });
  copyRuns(text, script, copied, script.text.length);
  return text;
}

/** The script with its holes pasted (above): stubs only where its shells read them alone. */
function builtScript(
  paster: ValuePaster,
  script: EmbeddedScript,
  paste: Omit<Paste, "flat">,
  isShared: boolean,
): EmbeddedScript {
  let text = pasteText(paster, script, { ...paste, flat: isShared ? new Set() : "all" });
  const flat = isShared ? flatReferences(text, script.mode) : new Set<number>();
  if (flat.size > 0) {
    text = pasteText(paster, script, { ...paste, flat });
  }
  const { text: derived, map } = text.builder.build();
  const flows = isShared ? heldFlows(text, script.mode) : [];
  const built = {
    ...{ ...script, text: derived, map, holes: text.holes, seams: text.seams, flows },
    valueRanges: [...text.held, ...pastedRanges(script, map), ...bodyRanges(text.bodies)],
  };
  const shared = [...text.bodies].map((node) => bodyScript(paster, node, built));
  return shared.length === 0 ? built : { ...built, shared };
}

/**
 * The part of a script that one shell reads, as a script of its own. The script is not pasted
 * yet, so it has no seams (only a paste writes them) and no variants or shared scripts.
 */
function shellPart(script: EmbeddedScript, shell: Span): EmbeddedScript {
  const isInside = (span: Span): boolean => span.start >= shell.start && span.end <= shell.end;
  const shift = (span: Span): Span => ({
    start: span.start - shell.start,
    end: span.end - shell.start,
  });
  const { variants: _variants, shared: _shared, seams: _seams, ...rest } = script;
  return {
    ...rest,
    text: script.text.slice(shell.start, shell.end),
    map: composeMaps(script.map, identityMap(shell)),
    holes: script.holes
      .filter((hole) => isInside(hole.span))
      .map((hole) => ({ ...hole, span: shift(hole.span) })),
  };
}

/** The shells of a script: each logical line in `line` mode, or the whole script. */
const shellsOf = (script: EmbeddedScript): Span[] =>
  script.mode === LINE_MODE ? logicalLines(script.text) : [{ start: 0, end: script.text.length }];

/**
 * The copies of one shell of a script for the further branches of its conditional values, or
 * none when they would read more than one use may (`MAX_PASTED_TEXT`): those references then
 * stay holes, named in `unpasted`, which gives a step there.
 */
function shellVariants(
  paster: ValuePaster,
  script: EmbeddedScript,
  choices: readonly HoleValues[],
  isShared: boolean,
): EmbeddedScript[] {
  const branched = choices.flatMap((values, hole) => ((values?.length ?? 0) > 1 ? [hole] : []));
  const copies = branched.reduce((sum, hole) => sum + (choices[hole]?.length ?? 1) - 1, 0);
  if (copies === 0) {
    return [];
  }
  if ((copies + 1) * script.text.length > MAX_PASTED_TEXT) {
    for (const hole of branched) {
      const offset = sourceOffset(script.map, script.holes[hole]?.span.start ?? 0);
      markUnpasted(paster, { offset, cause: DEEP_PASTE });
    }
    return [];
  }
  return branched.flatMap((hole) =>
    (choices[hole] ?? []).slice(1).map((_, index) => {
      const pick = (at: number): number => (at === hole ? index + 1 : 0);
      return builtScript(paster, script, { choices, pick }, isShared);
    }),
  );
}

/** The copies of each shell of a script for the branches of its conditional values (above). */
function scriptVariants(
  paster: ValuePaster,
  script: EmbeddedScript,
  choices: readonly HoleValues[],
  isShared: boolean,
): EmbeddedScript[] {
  if (!choices.some((values) => (values?.length ?? 0) > 1)) {
    return [];
  }
  let first = 0;
  return shellsOf(script).flatMap((shell) => {
    const part = shellPart(script, shell);
    const own = choices.slice(first, first + part.holes.length);
    first += part.holes.length;
    return shellVariants(paster, part, own, isShared);
  });
}

/** The choices of a script without the further branches of the holes named in `unpasted`. */
function keptChoices(paster: ValuePaster, script: EmbeddedScript, choices: readonly HoleValues[]) {
  const dropped = new Set(paster.unpasted.map(({ offset }) => offset));
  return choices.map((values, index) => {
    const hole = script.holes[index];
    const isDropped = hole !== undefined && dropped.has(sourceOffset(script.map, hole.span.start));
    return isDropped && (values?.length ?? 0) > 1 ? undefined : values;
  });
}

/**
 * The script that the shell reads once make has pasted the values it knows into `script`, whose
 * map points into the joined text; the script itself when it has no make reference. The map of
 * the result points into the joined text too, and so do those of its `variants` and `shared`.
 */
export function pastedScript(
  pasters: ValuePaster,
  script: EmbeddedScript,
  isShared = false,
): EmbeddedScript {
  if (!script.holes.some((hole) => hole.kind === "make-reference")) {
    return script;
  }
  const paster = pasters.at(sourceOffset(script.map, 0));
  const choices = scriptChoices(paster, script);
  const variants = scriptVariants(paster, script, choices, isShared);
  const base = builtScript(
    paster,
    script,
    { choices: keptChoices(paster, script, choices), pick: () => 0 },
    isShared,
  );
  return variants.length === 0 ? base : { ...base, variants };
}
