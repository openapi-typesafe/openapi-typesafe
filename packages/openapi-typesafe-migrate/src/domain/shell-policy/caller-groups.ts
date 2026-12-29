import type { Finding } from "../argument-findings.js";
import { owningFunction } from "../call-graph/shell-bodies.js";
import {
  callerRefusal,
  decideGroups,
  keptFindings,
  type LinkedMember,
  withKeptAt,
} from "../linked-renames.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { writtenSpanOf } from "../word-places.js";
import { programVariable } from "./held-program-blocks.js";

/**
 * A generator command and the callers that pass it words are one group (ADR-048, "Groups of
 * linked renames"). A caller known to pass an old flag that the tool does not rename where it is
 * written is a proven break: the new generator would get the old flag. So the group keeps the
 * old name, with a step at both ends, the command's name and the call with its flags. A caller
 * the tool cannot see past is only a possible break: the command is renamed, and the caller's
 * step says what to check. Commands that run one variable (`$GEN`) or sit in one function are
 * linked, so a kept member keeps them all.
 */

/** A generator command of a text: its findings, its callers' findings, its program word. */
export interface CallerMember {
  readonly invocation: Invocation;
  readonly own: readonly Finding[];
  readonly callers: readonly Finding[];
  readonly program: number;
  /** The caller that keeps the name, where the call graph knows it beside the steps. */
  readonly refusal?: CallerFlags | undefined;
  /** Where the command's program word is, which its callers' steps name when it is kept. */
  readonly at: string;
}

/** The ends a member links through: its function, and the variable it runs as its program. */
function linkedMember(member: CallerMember, index: number) {
  const { invocation, callers, program } = member;
  const variable = programVariable(invocation.words[program]?.raw ?? "");
  const functionName = owningFunction(invocation);
  const ends = [
    `command:${index}`,
    ...(functionName === undefined ? [] : [`function:${functionName}`]),
    ...(variable === undefined ? [] : [`variable:${variable}`]),
  ];
  const steps = callers.flatMap(({ manualStep }) => manualStep ?? []);
  const refusal = member.refusal ?? callerRefusal(steps);
  return { ends, refusal } satisfies LinkedMember<CallerFlags>;
}

/** A caller finding of a kept command, its step naming where the name was kept. */
const keptAtFinding = (finding: Finding, keptAt: string): Finding =>
  finding.manualStep === undefined
    ? finding
    : { ...finding, manualStep: withKeptAt(finding.manualStep, keptAt) };

/** A member's findings as decided: its own, and its callers'. */
export interface DecidedMember {
  readonly own: readonly Finding[];
  readonly callers: readonly Finding[];
}

/**
 * A kept member's findings (above). A command whose program is a variable's value renames no
 * word of its own: its program word refuses, so the value keeps the old name, with its step
 * (held-program-blocks.ts).
 */
function keptMember(member: CallerMember, refusal: CallerFlags): DecidedMember {
  const word = member.invocation.words[member.program];
  const blocker = word === undefined ? { start: 0, end: 0 } : writtenSpanOf(word);
  const renamed = member.own.find(({ change }) => change?.kind === "command-renamed");
  const keptAt = renamed?.change?.kind === "command-renamed" ? renamed.change.location : member.at;
  const callers = member.callers.filter(
    ({ change, callerSites }) => change?.kind !== "flag-renamed" && callerSites === undefined,
  );
  const held = renamed === undefined ? [{ offset: blocker.start, blockerSpan: blocker }] : [];
  return {
    own: [...keptFindings(member.own, refusal, blocker), ...held],
    callers: callers.map((finding) => keptAtFinding(finding, keptAt)),
  };
}

/** The findings of each member, decided as groups (above). */
export function callerGroupFindings(
  members: readonly CallerMember[],
): Map<Invocation, DecidedMember> {
  const refusals = decideGroups(members.map(linkedMember));
  return new Map(
    members.map((member, index) => {
      const refusal = refusals[index];
      return [member.invocation, refusal === undefined ? member : keptMember(member, refusal)];
    }),
  );
}
