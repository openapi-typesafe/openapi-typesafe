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

/** Whether a finding blocks the rename of its invocation: a word that cannot be renamed. */
const isBlocking = (finding: Finding): boolean => finding.blockerSpan !== undefined;

/** Whether a finding renames a flag or blocks: what a kept name keeps too. */
const isFlagFinding = (finding: Finding): boolean =>
  finding.change?.kind === "flag-renamed" || isBlocking(finding);

/** Whether a finding only blocks: an unknown variable, with no step of its own. */
const isOnlyBlocking = ({ blockerSpan, manualStep, change }: Finding): boolean =>
  blockerSpan !== undefined && manualStep === undefined && change === undefined;

/**
 * The one step of a kept invocation, at its name, with the kept flags and the word that blocked
 * it: step-words.ts names both as the Source writes them.
 */
function keptNameStep(renamed: Finding, flags: readonly Finding[], blocker: Finding | undefined) {
  const { change, edit } = renamed;
  const location = change !== undefined && "location" in change ? change.location : "";
  const kept = [...new Set(oldFlags(flags))];
  const manualStep: ManualStep = {
    kind: "old-name-in-command",
    location,
    word: "",
    ...(kept.length === 0 ? {} : { keptFlags: kept }),
    ...(blocker === undefined ? {} : { blockedBy: "" }),
    ...(blocker?.blockerValue === undefined ? {} : { blockerValue: blocker.blockerValue }),
  };
  const wordSpan = edit === undefined ? undefined : { start: edit.start, end: edit.end };
  const blockerSpan = blocker?.blockerSpan;
  return {
    offset: renamed.offset,
    manualStep,
    ...(wordSpan === undefined ? {} : { wordSpan }),
    ...(blockerSpan === undefined ? {} : { blockerSpan }),
  };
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
  const blocker = flags.find(isBlocking);
  const isNameWritten = renamed?.edit === undefined || isWrittenAsIs(renamed.edit);
  if (renamed === undefined || (isNameWritten && blocker === undefined)) {
    return [...program, ...flags.filter((finding) => !isOnlyBlocking(finding))];
  }
  const step: Finding = keptNameStep(renamed, flags, isNameWritten ? blocker : undefined);
  const others = program.filter((finding) => finding !== renamed);
  return [...others, step, ...flags.filter((finding) => !isFlagFinding(finding))];
}
