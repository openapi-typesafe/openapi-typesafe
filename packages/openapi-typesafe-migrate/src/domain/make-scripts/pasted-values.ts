import type { EmbeddedScript, Hole } from "../source/embedded-script.js";
import { sourceOffset } from "../source/source-map.js";
import {
  type HoleValues,
  MAX_PASTED_TEXT,
  scriptChoices,
  type ValuePaster,
} from "./paste-choices.js";
import { copyRuns, PastedText } from "./pasted-text.js";
import { appendValue, bodyScript, flatReferences } from "./value-nodes.js";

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
 * recipe line pastes the stub of a value's shared lists (`isShared`): the output of a
 * `$(shell)` call is text make reads again, and an uncertain line may not run at all, so they
 * paste each value whole, within the bound of one use.
 *
 * A reference with one value per branch of a conditional (`ifdef CI`) is pasted with each: the
 * script holds the first branch's, and `variants` one copy for each further branch of each such
 * reference, the others at their first. make-variant-findings.ts reads them all and keeps a
 * rename only where every copy that reads its text makes it.
 */

/** How a script is pasted: its values, the branch of each, and the references pasted whole. */
interface Paste {
  readonly choices: readonly HoleValues[];
  readonly pick: (hole: number) => number;
  readonly flat: ReadonlySet<number> | "all";
}

/** Appends a hole of the script that stays: its text as the script writes it, and the hole. */
function keepScriptHole(text: PastedText, script: EmbeddedScript, hole: Hole): void {
  const start = text.builder.length;
  copyRuns(text, script, hole.span.start, hole.span.end);
  text.holes.push({ kind: hole.kind, span: { start, end: text.builder.length } });
}

/** The text of a script with each hole pasted as `paste` says. */
function pasteText(paster: ValuePaster, script: EmbeddedScript, paste: Paste): PastedText {
  const text = new PastedText(paster, sourceOffset(script.map, 0));
  let copied = 0;
  script.holes.forEach((hole, index) => {
    copyRuns(text, script, copied, hole.span.start);
    const value = paste.choices[index]?.[paste.pick(index)];
    const isFlat = paste.flat === "all" || paste.flat.has(index);
    const place = { offset: sourceOffset(script.map, hole.span.start), reference: index, isFlat };
    if (value === undefined || !appendValue(text, value, place)) {
      keepScriptHole(text, script, hole);
    }
    copied = hole.span.end;
  });
  copyRuns(text, script, copied, script.text.length);
  return text;
}

/** The script with its holes pasted (above): stubs only where the line reads them alone. */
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
  const built = { ...script, text: derived, map, holes: text.holes, seams: text.seams };
  const shared = [...text.bodies].map((node) => bodyScript(paster, node, built));
  return shared.length === 0 ? built : { ...built, shared };
}

/**
 * The choices of a script, without the further branches of its conditional values when reading
 * a copy for each would read more than one use may (`MAX_PASTED_TEXT`): those references stay
 * holes, named in `unpasted`, which gives a step there.
 */
function boundedChoices(paster: ValuePaster, script: EmbeddedScript): readonly HoleValues[] {
  const choices = scriptChoices(paster, script);
  const copies = choices.reduce((sum, values) => sum + Math.max(0, (values?.length ?? 0) - 1), 0);
  if ((copies + 1) * script.text.length <= MAX_PASTED_TEXT) {
    return choices;
  }
  return choices.map((values, index) => {
    if (values === undefined || values.length < 2) {
      return values;
    }
    const hole = script.holes[index];
    paster.unpasted.push(hole === undefined ? 0 : sourceOffset(script.map, hole.span.start));
    return undefined;
  });
}

/**
 * The script that the shell reads once make has pasted the values it knows into `script`, whose
 * map points into the joined text; the script itself when it has no make reference. The map of
 * the result points into the joined text too, and so do those of its `variants` and `shared`.
 */
export function pastedScript(
  paster: ValuePaster,
  script: EmbeddedScript,
  isShared = false,
): EmbeddedScript {
  if (!script.holes.some((hole) => hole.kind === "make-reference")) {
    return script;
  }
  const choices = boundedChoices(paster, script);
  const base = builtScript(paster, script, { choices, pick: () => 0 }, isShared);
  const variants = choices.flatMap((values, hole) =>
    (values ?? []).slice(1).map((_, index) => {
      const pick = (at: number): number => (at === hole ? index + 1 : 0);
      return builtScript(paster, script, { choices, pick }, isShared);
    }),
  );
  return variants.length === 0 ? base : { ...base, variants };
}
