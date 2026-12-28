import type { Finding, Locate } from "./argument-findings.js";
import { keptInSpans } from "./linked-renames.js";
import { appendAll } from "./list-append.js";
import type { MakeTextIndex } from "./make-text-index.js";
import type { Span } from "./source/span.js";

/**
 * A make variable whose value runs the generator with `$(1)` and the `$(call NAME,…)` that pass
 * it words are one group (ADR-048, "Groups of linked renames"): a call that passes an old flag
 * keeps the old name in the variable's value, and the call gets a step that names both. A call
 * whose words make computes (`$(call run,$(F))`) is only a possible break: the value's own step
 * says what to check. The calls and the variables' lines are read in make-call-sites.ts.
 */

/**
 * A read of a joined Makefile: its text, the index of that text read once for all its reads,
 * places, and whether an offset is in this read.
 */
export interface CallRead {
  readonly text: string;
  readonly index: MakeTextIndex;
  readonly locate: Locate;
  readonly isHere: (offset: number) => boolean;
}

/**
 * The findings of a Makefile read with each variable that a call passes old flags kept (above),
 * and a step at each such call of this read.
 */
export function makeCallGroups(findings: readonly Finding[], file: CallRead): Finding[] {
  const { text, locate } = file;
  let decided: Finding[] = [...findings];
  for (const { start, flags, spans } of file.index.flaggedCalls()) {
    if (!decided.some((finding) => isRenameIn(finding, spans))) {
      continue;
    }
    const location = locate(start);
    const keptAt = locate(spans[0]?.start ?? 0);
    decided = keptInSpans(decided, { text, spans: [...spans] }, { location, flags: [...flags] });
    const manualStep = { kind: "caller-arguments", location, flags: [...flags], keptAt } as const;
    appendAll(decided, file.isHere(start) ? [{ offset: start, manualStep }] : []);
  }
  return decided;
}

/** Whether a finding renames the generator's name in one of the spans. */
const isRenameIn = ({ change, offset }: Finding, spans: readonly Span[]): boolean =>
  change?.kind === "command-renamed" &&
  spans.some(({ start, end }) => start <= offset && offset < end);
