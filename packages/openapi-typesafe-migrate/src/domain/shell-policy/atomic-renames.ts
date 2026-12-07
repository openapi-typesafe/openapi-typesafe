import type { Finding } from "../argument-findings.js";
import type { ManualStep } from "../migration-findings.js";
import type { Span } from "../source/span.js";

/**
 * The renames of one invocation are atomic (ADR-048), in both directions: the program name and
 * every old flag after it are renamed together, or none is. A name that the Source does not
 * write in one piece (a YAML escape in it, a make value pasted into it) cannot be edited; a flag
 * that quotes split, or that a variable holds, cannot be renamed where it is written. Either
 * blocks the whole invocation: it keeps its name and its flags, and one step names the blocking
 * word and the kept flags, so neither generator ever gets the other's flags.
 */

/** Whether the Source writes the text of a span of a read text as it is, in one piece. */
export type IsWrittenAsIs = (span: Span) => boolean;

/** Every span of a script file is the file's own text. */
export const WRITTEN_AS_IS: IsWrittenAsIs = () => true;

/** The old flags that renames of flags change, or that blocking steps keep. */
const oldFlags = (flags: readonly Finding[]): string[] =>
  flags.flatMap(({ change, manualStep }) => {
    if (change?.kind === "flag-renamed") {
      return [change.from];
    }
    if (manualStep?.kind === "split-flag") {
      return [manualStep.flag];
    }
    return manualStep?.kind === "flags-in-variable" ? manualStep.flags : [];
  });

/** The word of a flag finding that the tool cannot rename where it is written, if it is one. */
function blockingWord({ manualStep }: Finding): string | undefined {
  if (manualStep?.kind === "split-flag") {
    return manualStep.flag;
  }
  return manualStep?.kind === "flags-in-variable" ? manualStep.variable : undefined;
}

/** Whether a finding renames a flag or blocks: what a kept name keeps too. */
const isFlagFinding = (finding: Finding): boolean =>
  finding.change?.kind === "flag-renamed" || blockingWord(finding) !== undefined;

/** The one step of a kept invocation, at its name, with the kept flags and what blocked it. */
function keptNameStep(renamed: Finding, flags: readonly Finding[], blockedBy: string | undefined) {
  const { change, edit } = renamed;
  const location = change !== undefined && "location" in change ? change.location : "";
  const kept = [...new Set(oldFlags(flags))];
  const manualStep: ManualStep = {
    kind: "old-name-in-command",
    location,
    word: "",
    ...(kept.length === 0 ? {} : { keptFlags: kept }),
    ...(blockedBy === undefined ? {} : { blockedBy }),
  };
  const wordSpan = edit === undefined ? undefined : { start: edit.start, end: edit.end };
  return { offset: renamed.offset, manualStep, ...(wordSpan === undefined ? {} : { wordSpan }) };
}

/**
 * The findings of a program word and of the flags after it, atomic: a rename of the program that
 * the Source cannot take, or flags that cannot be renamed, keep the whole invocation as it is,
 * with one step at the name.
 */
export function atomicProgramFindings(
  program: readonly Finding[],
  flags: readonly Finding[],
  isWrittenAsIs: IsWrittenAsIs,
): Finding[] {
  const renamed = program.find(({ change, edit }) => change?.kind === "command-renamed" && edit);
  const blockedBy = flags.map(blockingWord).find((word) => word !== undefined);
  const isNameWritten = renamed?.edit === undefined || isWrittenAsIs(renamed.edit);
  if (renamed === undefined || (isNameWritten && blockedBy === undefined)) {
    return [...program, ...flags];
  }
  const step: Finding = keptNameStep(renamed, flags, isNameWritten ? blockedBy : undefined);
  const others = program.filter((finding) => finding !== renamed);
  return [...others, step, ...flags.filter((finding) => !isFlagFinding(finding))];
}
