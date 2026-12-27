/**
 * Renames whose halves must agree are decided as one group (ADR-048, "Groups of linked
 * renames"): a body and the callers that pass it words, a value and the commands that read it.
 * Each member names its link ends (the function it is in, the variable it runs, the value it
 * sets); members that share an end are linked, and a group is a connected component of the
 * links. A group is renamed only when no member refuses; otherwise every member keeps its old
 * name, with the refusal of the group. Cycles of links are one component, so no order and no
 * fixpoint are needed: a union-find over the ends, in near-linear time.
 */

import type { Finding } from "./argument-findings.js";
import type { ManualStep } from "./migration-findings.js";
import type { Span } from "./source/span.js";
import type { CallerFlags } from "./variable-flag-steps.js";
import type { WordSpan } from "./word-places.js";

/**
 * The first caller step that names old flags passed to a body: a proven break, so the refusal
 * of the body's group. A caller step with no flag seen is an open edge, which refuses nothing.
 */
export function callerRefusal(steps: readonly ManualStep[]): CallerFlags | undefined {
  for (const step of steps) {
    if (step.kind === "caller-arguments" && step.flags.length > 0) {
      return { location: step.location, flags: step.flags };
    }
  }
  return undefined;
}

/** A caller step that names old flags, naming where the body kept the generator's name. */
export const withKeptAt = (step: ManualStep, keptAt: string): ManualStep =>
  step.kind === "caller-arguments" && step.flags.length > 0 ? { ...step, keptAt } : step;

/**
 * Why a body or value keeps its name: a caller or reader that passes old flags, or a reader the
 * tool cannot see into (`readBy`, value-readers.ts).
 */
export type KeptReason = CallerFlags | { readonly readBy: string };

/** The old flags that a kept body's renames would have changed. */
const renamedFlags = (findings: readonly Finding[]): string[] => [
  ...new Set(
    findings.flatMap(({ change }) => (change?.kind === "flag-renamed" ? [change.from] : [])),
  ),
];

/**
 * The findings of a kept body: each name rename a step that names the caller, and no flag
 * renamed. The step's blocker is the program word, so the uses of a value it runs keep the
 * value too (held-program-blocks.ts). With the file's `text`, the step names its word as the
 * file writes it; else the shell reading names it (step-words.ts).
 */
export function keptFindings(
  findings: readonly Finding[],
  refusal: KeptReason,
  blocker: WordSpan,
  text?: string,
): Finding[] {
  const flags = renamedFlags(findings);
  return findings.flatMap((finding): Finding[] => {
    const { change, edit } = finding;
    if (change?.kind === "flag-renamed") {
      return [];
    }
    if (change?.kind !== "command-renamed" || edit === undefined) {
      return [finding];
    }
    const manualStep: ManualStep = {
      kind: "old-name-in-command",
      location: change.location,
      word: text?.slice(edit.start, edit.end) ?? "",
      ...("readBy" in refusal ? { readBy: refusal.readBy } : { calledWith: refusal }),
      ...(flags.length === 0 ? {} : { keptFlags: flags }),
    };
    const wordSpan = { start: edit.start, end: edit.end };
    return [{ offset: finding.offset, manualStep, wordSpan, blockerSpan: blocker }];
  });
}

/**
 * The findings of a file whose bodies in `spans` a caller reaches with old flags (an image's
 * `ENTRYPOINT`, a recipe line that pastes a command-line value): kept in each span, as above.
 */
export function keptInSpans(
  findings: readonly Finding[],
  file: { readonly text: string; readonly spans: readonly Span[] },
  refusal: KeptReason,
): Finding[] {
  const { text, spans } = file;
  const spanOf = (finding: Finding) =>
    spans.find(({ start, end }) => start <= finding.offset && finding.offset < end);
  const outside = findings.filter((finding) => spanOf(finding) === undefined);
  const kept = spans.flatMap((span) => {
    const inSpan = findings.filter((finding) => spanOf(finding) === span);
    return keptFindings(inSpan, refusal, span, text);
  });
  return [...outside, ...kept];
}

/** A member of a group: the ends it links through, and why it refuses alone, if it does. */
export interface LinkedMember<Refusal> {
  readonly ends: readonly string[];
  readonly refusal: Refusal | undefined;
}

/** The root of a member's component, with path halving. */
function rootOf(parents: number[], member: number): number {
  let at = member;
  while (parents[at] !== at) {
    const parent = parents[at] as number;
    parents[at] = parents[parent] as number;
    at = parents[at] as number;
  }
  return at;
}

/** Joins the components of two members, the smaller under the larger. */
function join(parents: number[], sizes: number[], one: number, other: number): void {
  const [big, small] = [rootOf(parents, one), rootOf(parents, other)].sort(
    (left, right) => (sizes[right] ?? 0) - (sizes[left] ?? 0),
  ) as [number, number];
  if (big !== small) {
    parents[small] = big;
    sizes[big] = (sizes[big] ?? 0) + (sizes[small] ?? 0);
  }
}

/**
 * For each member, in order, the first refusal of its group (by member order), or undefined
 * where the group renames.
 */
export function decideGroups<Refusal>(
  members: readonly LinkedMember<Refusal>[],
): (Refusal | undefined)[] {
  const parents = members.map((_, index) => index);
  const sizes = members.map(() => 1);
  const firstAt = new Map<string, number>();
  for (const [index, { ends }] of members.entries()) {
    for (const end of ends) {
      const first = firstAt.get(end);
      if (first === undefined) {
        firstAt.set(end, index);
      } else {
        join(parents, sizes, first, index);
      }
    }
  }
  const refusals = new Map<number, Refusal>();
  for (const [index, { refusal }] of members.entries()) {
    const root = rootOf(parents, index);
    if (refusal !== undefined && !refusals.has(root)) {
      refusals.set(root, refusal);
    }
  }
  return members.map((_, index) => refusals.get(rootOf(parents, index)));
}
