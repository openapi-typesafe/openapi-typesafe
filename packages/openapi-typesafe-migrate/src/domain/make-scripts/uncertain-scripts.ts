import type { Finding, Locate } from "../argument-findings.js";
import type { UncertainCause, UncertainText } from "../make-line-types.js";
import { DEFAULT_RECIPE_PREFIX } from "../make-recipe-prefix.js";
import type { MakeWordVariables } from "../make-variables.js";
import type { ManualStep } from "../migration-findings.js";
import { renamesOf } from "../shared-container-places.js";
import { composeMaps, type SourceMap } from "../source/source-map.js";
import { type ExpansionLevels, evaluatedMakeText } from "./evaluated-text.js";
import { makeText } from "./make-text.js";
import { type MakeScriptRead, placedVariables } from "./makefile-scripts.js";
import { pastedScript, valuePaster } from "./pasted-values.js";
import { recipeLineScript } from "./recipe-scripts.js";

/**
 * The make text whose role the tool does not know (make-line-types.ts `UncertainText`), read by
 * the same shell path as every recipe: as make leaves the text (evaluated-text.ts), as the shell
 * text of a recipe line. Uncertainty changes only the outcome: each rename the policy decides
 * there becomes a step (`uncertainFindings`), as make may run the text or not.
 */

const BLANK_RE = /\s/;

/** The prefixes make may read a line with: its known prefix, or a tab and its first character. */
function prefixesOf(uncertain: UncertainText, text: string): string[] {
  if (uncertain.recipePrefix !== undefined) {
    return [uncertain.recipePrefix];
  }
  const first = text[0] ?? DEFAULT_RECIPE_PREFIX;
  return BLANK_RE.test(first) ? [DEFAULT_RECIPE_PREFIX] : [DEFAULT_RECIPE_PREFIX, first];
}

/** The reads of the uncertain texts of a Makefile's joined text `text`. */
export function uncertainReads(
  text: string,
  uncertain: readonly UncertainText[],
  words: MakeWordVariables,
  levels: ExpansionLevels,
): MakeScriptRead[] {
  const paster = valuePaster(makeText(text), words);
  return uncertain.flatMap((range) => {
    const derived = evaluatedMakeText(text, range, levels);
    const make = makeText(derived.text);
    const placed = { text: derived.text, map: derived.map, joined: text };
    const variablesIn = (runMap: SourceMap) => placedVariables(words, runMap, placed);
    return prefixesOf(range, derived.text).map((prefix): MakeScriptRead => {
      const script = recipeLineScript(make, { start: 0, end: derived.text.length }, prefix);
      const map = composeMaps(derived.map, script.map);
      const read = { script: pastedScript(paster, { ...script, map }), variablesIn };
      return { read, start: range.start, end: range.end, isEvaluated: false };
    });
  });
}

/** Where the findings of uncertain reads are placed, and the uncertain texts they come from. */
export interface UncertainPlace {
  readonly text: string;
  readonly locate: Locate;
  readonly uncertain: readonly UncertainText[];
}

/** Why the text at an offset is uncertain: the cause of the innermost uncertain text there. */
function causeAt(uncertain: readonly UncertainText[], at: number): UncertainCause {
  const holding = uncertain.filter(({ start, end }) => start <= at && at < end);
  const innermost = holding.sort((left, right) => right.start - left.start)[0];
  // Each edit comes from the read of one uncertain text, so one always holds it.
  return innermost?.cause ?? "rejected-line";
}

/**
 * The findings of uncertain reads as their outcome: the steps stay, and the edits at each line
 * become one step that names their renames and why the line is uncertain.
 */
export function uncertainFindings(found: readonly Finding[], place: UncertainPlace): Finding[] {
  const steps = found.filter(({ edit, manualStep }) => edit === undefined && manualStep);
  const byLocation = new Map<string, Finding[]>();
  for (const finding of found) {
    if (finding.edit !== undefined) {
      const location = place.locate(finding.edit.start);
      byLocation.set(location, [...(byLocation.get(location) ?? []), finding]);
    }
  }
  const renameSteps = [...byLocation].map(([location, edits]): Finding => {
    const first = edits[0] as Finding;
    const manualStep: ManualStep = {
      kind: "uncertain-make-text",
      location,
      cause: causeAt(place.uncertain, first.edit?.start ?? first.offset),
      renames: renamesOf(edits, place.text),
    };
    return { offset: first.offset, manualStep };
  });
  return [...steps, ...renameSteps];
}
