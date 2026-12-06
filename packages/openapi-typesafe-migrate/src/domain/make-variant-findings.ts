import type { Finding, Locate } from "./argument-findings.js";
import type { ManualStep } from "./migration-findings.js";
import { renamesOf } from "./shared-container-places.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import type { SourceMap } from "./source/source-map.js";

/**
 * The findings of make scripts with a value per branch of a conditional (pasted-values.ts
 * `variants`): make runs one branch, the tool does not know which, so each copy is read. A step of
 * any copy stays. A rename stays only where every copy whose shell reads its text makes it: the
 * generator in both branches with `-it` on the line renames `-it`; `-it` after a value whose other
 * branch is `echo ;` runs no generator there, so it is one step that names it, never silence.
 */

/**
 * The Source ranges a script's text comes from, sorted and merged (a value pasted twice gives
 * the same range twice), to tell whether it reads an offset.
 */
function sourceRanges(map: SourceMap): [number, number][] {
  const sorted = map.runs
    .map((run): [number, number] => [run.source, run.source + (run.sourceLength ?? run.length)])
    .sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Whether the sorted ranges hold `offset`, by binary search over their starts. */
function holds(ranges: readonly [number, number][], offset: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [start, end] = ranges[middle] as [number, number];
    if (offset < start) {
      high = middle - 1;
    } else if (offset >= end) {
      low = middle + 1;
    } else {
      return true;
    }
  }
  return false;
}

const editKey = ({ edit }: Finding): string =>
  edit === undefined ? "" : `${edit.start}:${edit.end}:${edit.text}`;
const stepKey = (finding: Finding): string =>
  `${finding.offset}:${JSON.stringify(finding.manualStep)}`;

/** The findings of each copy of one script, merged (above). */
function variantFindings(text: string, read: EmbeddedRead, locate: Locate): Finding[] {
  const { variants = [], ...base } = read.script;
  const scripts: EmbeddedScript[] = [base, ...variants];
  const found = scripts.map((script) => embeddedFindings(text, [{ ...read, script }], locate));
  const ranges = scripts.map((script) => sourceRanges(script.map));
  const keys = found.map((each) => new Set(each.map(editKey)));
  const steps = new Map<string, Finding>();
  const edits = new Map<string, Finding>();
  for (const finding of found.flat()) {
    if (finding.edit === undefined) {
      steps.set(stepKey(finding), finding);
    } else {
      edits.set(editKey(finding), finding);
    }
  }
  const isAgreed = (finding: Finding): boolean =>
    ranges.every(
      (each, index) =>
        !holds(each, (finding.edit as { start: number }).start) ||
        (keys[index] as Set<string>).has(editKey(finding)),
    );
  const agreed = [...edits.values()].filter(isAgreed);
  const differing = [...edits.values()].filter((finding) => !isAgreed(finding));
  return [...steps.values(), ...agreed, ...differingSteps(differing, text, locate)];
}

/** One step per line for the renames the copies do not agree on. */
function differingSteps(edits: readonly Finding[], text: string, locate: Locate): Finding[] {
  const byLocation = new Map<string, Finding[]>();
  for (const finding of edits) {
    const location = locate(finding.edit?.start ?? finding.offset);
    byLocation.set(location, [...(byLocation.get(location) ?? []), finding]);
  }
  return [...byLocation].map(([location, held]): Finding => {
    const manualStep: ManualStep = {
      kind: "uncertain-make-text",
      location,
      cause: "conditional-value",
      renames: renamesOf(held, text),
    };
    return { offset: (held[0] as Finding).offset, manualStep };
  });
}

/** The findings of make scripts, those with copies per branch merged (above). */
export function makeScriptFindings(
  text: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
): Finding[] {
  const plain = reads.filter((read) => read.script.variants === undefined);
  const varied = reads.filter((read) => read.script.variants !== undefined);
  return [
    ...embeddedFindings(text, plain, locate),
    ...varied.flatMap((read) => variantFindings(text, read, locate)),
  ];
}
