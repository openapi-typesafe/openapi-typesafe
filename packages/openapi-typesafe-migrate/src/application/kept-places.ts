import type { Change, ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * A caller's step says where the tool kept the generator's name with its old flags (`keptAt`, a
 * file or a `file:line`). The group decides that before the file there is migrated, and an open
 * caller of that file renames it after all (round 27, jm-positional: a just recipe that callers
 * the tool cannot see reach). So the note is earned at the plan's exit: it stays only where the
 * place is still kept in the plan (below).
 */

/** A planned file as the check reads it: its path, the text it will have, and its changes. */
export interface PlannedText {
  readonly path: string;
  readonly text: string;
  readonly changes: readonly Change[];
}

/** Whether a kept place is still kept in the plan. */
export type IsKeptPlace = (place: string) => boolean;

/**
 * The check of kept places over the plan. A `file:line` place is kept unless the plan renames
 * the generator at that line (a kept use need not hold the name: `$GEN a.yaml`); a file is kept
 * while its text still names the old generator. A place the plan does not hold is not checked.
 */
export function keptPlaces(files: readonly PlannedText[]): IsKeptPlace {
  const texts = new Map(files.map(({ path, text }) => [path, text]));
  const renamedAt = new Set(
    files.flatMap(({ changes }) =>
      changes.flatMap((change) => (change.kind === "command-renamed" ? [change.location] : [])),
    ),
  );
  return (place) => {
    const whole = texts.get(place);
    return whole === undefined ? !renamedAt.has(place) : whole.includes(GENERATOR_COMMAND);
  };
}

/** A step without its kept note when the plan renamed the place after all. */
export function withEarnedKeptAt(step: ManualStep, isKept: IsKeptPlace): ManualStep {
  if (step.kind !== "caller-arguments" || step.keptAt === undefined || isKept(step.keptAt)) {
    return step;
  }
  const { keptAt: _keptAt, ...rest } = step;
  return rest;
}
