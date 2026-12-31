import type { ManualStep } from "../domain/migration-findings.js";

/**
 * The steps of one file as the report prints them. Steps that differ in nothing but their line have
 * one cause and one advice, so they are one line of the report, which names each of their lines
 * (`a_test.go:801, 805, 823: …`). The log keeps a step for each line: a program reads it.
 */

const LINE_SEPARATOR = ":";
const LINE_RE = /^\d+$/;

/** A step's place in lines of a file, or undefined for another place (`scripts.gen`). */
function linePlace(step: ManualStep): { readonly file: string; readonly line: string } | undefined {
  const location = "location" in step ? step.location : "";
  const at = location.lastIndexOf(LINE_SEPARATOR);
  const line = location.slice(at + 1);
  return at === -1 || !LINE_RE.test(line) ? undefined : { file: location.slice(0, at), line };
}

/** The steps, those that differ only in their line as one, at the place of the first. */
export function joinedSteps(steps: readonly ManualStep[]): ManualStep[] {
  const groups = new Map<string, { readonly step: ManualStep; readonly lines: Set<string> }>();
  steps.forEach((step, index) => {
    const place = linePlace(step);
    const key =
      place === undefined ? String(index) : JSON.stringify({ ...step, location: place.file });
    const group = groups.get(key) ?? { step, lines: new Set() };
    groups.set(key, group);
    if (place !== undefined) {
      group.lines.add(place.line);
    }
  });
  return [...groups.values()].map(({ step, lines }) => {
    const place = linePlace(step);
    return place === undefined
      ? step
      : { ...step, location: `${place.file}${LINE_SEPARATOR}${[...lines].join(", ")}` };
  });
}
