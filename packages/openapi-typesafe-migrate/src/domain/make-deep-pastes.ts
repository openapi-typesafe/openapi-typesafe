import type { Finding, Locate } from "./argument-findings.js";
import type { ManualStep } from "./migration-findings.js";
import { renamesOf } from "./shared-container-places.js";

/**
 * The step at each reference that make pastes past the bounds of one use (paste-choices.ts:
 * nested too deep, a value that pastes itself, or a line too long; `unpasted`): the line is
 * read with the reference as one word, which is not how the shell reads it, so each rename on
 * the line becomes part of one step there, and the step is given even when that read finds
 * nothing (ADR-048: never silence).
 */

/** Where the findings of a read are named, and the joined text their edits are in. */
export interface DeepPastePlace {
  readonly text: string;
  readonly locate: Locate;
}

/** The findings of a read with the edits on each line of `unpasted` made one step there. */
export function deepPasteFindings(
  found: readonly Finding[],
  unpasted: readonly number[],
  place: DeepPastePlace,
): Finding[] {
  if (unpasted.length === 0) {
    return [...found];
  }
  const byLocation = new Map<string, { offset: number; edits: Finding[] }>();
  for (const offset of unpasted) {
    const location = place.locate(offset);
    if (!byLocation.has(location)) {
      byLocation.set(location, { offset, edits: [] });
    }
  }
  const kept = found.filter((finding) => {
    const line = finding.edit === undefined ? undefined : place.locate(finding.edit.start);
    const held = line === undefined ? undefined : byLocation.get(line);
    held?.edits.push(finding);
    return held === undefined;
  });
  const steps = [...byLocation].map(([location, { offset, edits }]): Finding => {
    const manualStep: ManualStep = {
      kind: "uncertain-make-text",
      location,
      cause: "deep-paste",
      renames: renamesOf(edits, place.text),
    };
    return { offset, manualStep };
  });
  return [...kept, ...steps];
}
