import type { Finding } from "./argument-findings.js";
import type { KeptPackageStep, KeptProgramStep } from "./kept-package-step.js";
import type { ManualStep, OldNameStepKind } from "./migration-findings.js";

/**
 * One step per place of a program that the tool keeps. A place may be read more than once: a make
 * value that a recipe pastes is read alone and in the recipe, which may name its word in two
 * ways, and the entrypoint of an image is read alone and with each command that gives it its
 * words. The first step stays, with the old flags that any of the readings found after it.
 */

type ProgramStep = Extract<
  ManualStep,
  { kind: OldNameStepKind | KeptPackageStep["kind"] | KeptProgramStep["kind"] }
>;

const PROGRAM_STEP_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  "old-name-in-command",
  "versioned-command",
  "old-package-file",
  "pinned-package",
]);

const isProgramStep = (step: ManualStep | undefined): step is ProgramStep =>
  step !== undefined && PROGRAM_STEP_KINDS.has(step.kind);

/** The old flags that a step names with the program. */
const flagsOf = (step: ProgramStep): readonly string[] =>
  ("word" in step ? step.keptFlags : step.flags) ?? [];

/** The step with these old flags, or as it is where it names them all. */
function withFlags(step: ProgramStep, flags: readonly string[]): ProgramStep {
  if (flags.length === flagsOf(step).length) {
    return step;
  }
  return "word" in step ? { ...step, keptFlags: flags } : { ...step, flags };
}

const placeOf = (step: ProgramStep, offset: number): string => `${step.kind} ${offset}`;

/** The findings with one step for each kept program (above). */
export function oneStepPerProgram(found: readonly Finding[]): Finding[] {
  const flags = new Map<string, Set<string>>();
  for (const { offset, manualStep } of found) {
    if (isProgramStep(manualStep)) {
      const place = placeOf(manualStep, offset);
      const known = flags.get(place) ?? new Set();
      flags.set(place, new Set([...known, ...flagsOf(manualStep)]));
    }
  }
  return found.flatMap((finding): Finding[] => {
    const { offset, manualStep } = finding;
    if (!isProgramStep(manualStep)) {
      return [finding];
    }
    const place = placeOf(manualStep, offset);
    const all = flags.get(place);
    flags.delete(place);
    return all === undefined ? [] : [{ ...finding, manualStep: withFlags(manualStep, [...all]) }];
  });
}
