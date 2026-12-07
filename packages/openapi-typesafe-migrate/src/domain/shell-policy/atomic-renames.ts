import type { Finding } from "../argument-findings.js";
import type { ManualStep } from "../migration-findings.js";
import type { Span } from "../source/span.js";

/**
 * The renames of one invocation are atomic (ADR-048): a flag of the generator is renamed only
 * where its program name is renamed too. A name that the Source does not write in one piece (a
 * YAML escape in it, a make value pasted into it) cannot be edited, so it is a step; the flags
 * after it are then kept as well, and the step names them, since the old generator would get
 * the new flags otherwise.
 */

/** Whether the Source writes the text of a span of a read text as it is, in one piece. */
export type IsWrittenAsIs = (span: Span) => boolean;

/** Every span of a script file is the file's own text. */
export const WRITTEN_AS_IS: IsWrittenAsIs = () => true;

/** The old flags that renames of flags change, or that split flags keep. */
const oldFlags = (flags: readonly Finding[]): string[] =>
  flags.flatMap(({ change, manualStep }) => {
    if (change?.kind === "flag-renamed") {
      return [change.from];
    }
    return manualStep?.kind === "split-flag" ? [manualStep.flag] : [];
  });

/** Whether a finding renames a flag or keeps a split one: what a kept name keeps too. */
const isFlagFinding = ({ change, manualStep }: Finding): boolean =>
  change?.kind === "flag-renamed" || manualStep?.kind === "split-flag";

/**
 * The findings of a program word and of the flags after it, atomic: a rename of the program that
 * the Source cannot take becomes one step at the name, with the flags kept and named in it.
 */
export function atomicProgramFindings(
  program: readonly Finding[],
  flags: readonly Finding[],
  isWrittenAsIs: IsWrittenAsIs,
): Finding[] {
  const renamed = program.find(({ change, edit }) => change?.kind === "command-renamed" && edit);
  if (renamed?.edit === undefined || isWrittenAsIs(renamed.edit)) {
    return [...program, ...flags];
  }
  const { change, edit } = renamed;
  const location = change !== undefined && "location" in change ? change.location : "";
  const kept = [...new Set(oldFlags(flags))];
  const manualStep: ManualStep = {
    kind: "old-name-in-command",
    location,
    word: "",
    ...(kept.length === 0 ? {} : { keptFlags: kept }),
  };
  const wordSpan = { start: edit.start, end: edit.end };
  const step: Finding = { offset: renamed.offset, manualStep, wordSpan };
  const others = program.filter((finding) => finding !== renamed);
  return [...others, step, ...flags.filter((finding) => !isFlagFinding(finding))];
}
