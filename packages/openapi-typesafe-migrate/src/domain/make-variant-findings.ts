import type { Finding, Locate } from "./argument-findings.js";
import type { UncertainCause } from "./make-line-types.js";
import type { ManualStep } from "./migration-findings.js";
import { renamesOf } from "./shared-container-places.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import type { SourceMap } from "./source/source-map.js";

/**
 * The findings of make scripts that read the same text in more than one way. Make runs one
 * branch of a conditional value, the tool does not know which, so a script with a value per
 * branch is read once per copy (pasted-values.ts `variants`); and a value is pasted into each
 * recipe that uses it, with the values make reads there (make-use-words.ts), so the recipes of
 * two targets may read one value's text with different programs. A step of any read stays. A
 * rename in text that several reads hold stays only where each of them makes it: the generator
 * in both branches with `-it` on the line renames `-it`; `-it` after a value whose other branch
 * or other target runs another program is one step that names it, never silence and never a
 * flag handed to that program.
 */

const CONDITIONAL_CAUSE: UncertainCause = "conditional-value";
const SHARED_CAUSE: UncertainCause = "shared-value";

/**
 * The Source ranges of the make values a script reads (embedded-script.ts `valueRanges`): those
 * it pastes and those it holds as words. Its own text is not shared this way: a `$(shell …)` in
 * a recipe line is read by the call and the line, as one command.
 */
const readRanges = (script: EmbeddedScript): [number, number][] =>
  (script.valueRanges ?? []).map(({ start, end }): [number, number] => [start, end]);

/** Ranges sorted and merged (a value pasted twice gives the same range twice). */
function merged(ranges: readonly [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((left, right) => left[0] - right[0]);
  const result: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = result.at(-1);
    if (last !== undefined && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      result.push([start, end]);
    }
  }
  return result;
}

/** The Source ranges a script's text comes from, sorted and merged, to tell what it reads. */
const sourceRanges = (map: SourceMap): [number, number][] =>
  merged(map.runs.map((run) => [run.source, run.source + (run.sourceLength ?? run.length)]));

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

/** The edits of findings each agreed by the reads `isAgreed` names, the others in `differing`. */
interface Agreement {
  readonly agreed: Finding[];
  readonly differing: Finding[];
}

/** Splits findings into steps, agreed edits and differing ones (`Agreement`). */
function agreement(found: readonly Finding[], isAgreed: (edit: Finding) => boolean) {
  const steps = new Map<string, Finding>();
  const edits = new Map<string, Finding>();
  for (const finding of found) {
    if (finding.edit === undefined) {
      steps.set(stepKey(finding), finding);
    } else {
      edits.set(editKey(finding), finding);
    }
  }
  const all = [...edits.values()];
  const result: Agreement = {
    agreed: all.filter(isAgreed),
    differing: all.filter((finding) => !isAgreed(finding)),
  };
  return { steps: [...steps.values()], ...result };
}

/** The findings of each copy of one script, merged (above). */
function variantFindings(text: string, read: EmbeddedRead, locate: Locate): Finding[] {
  const { variants = [], ...base } = read.script;
  const scripts: EmbeddedScript[] = [base, ...variants];
  const found = scripts.map((script) => embeddedFindings(text, [{ ...read, script }], locate));
  const ranges = scripts.map((script) => sourceRanges(script.map));
  const keys = found.map((each) => new Set(each.map(editKey)));
  const isAgreed = (finding: Finding): boolean =>
    ranges.every(
      (each, index) =>
        !holds(each, (finding.edit as { start: number }).start) ||
        (keys[index] as Set<string>).has(editKey(finding)),
    );
  const { steps, agreed, differing } = agreement(found.flat(), isAgreed);
  return [...steps, ...agreed, ...differingSteps(differing, { text, locate }, CONDITIONAL_CAUSE)];
}

/** The findings of one read on its own, its copies merged. */
const ownFindings = (text: string, read: EmbeddedRead, locate: Locate): Finding[] =>
  read.script.variants === undefined
    ? embeddedFindings(text, [read], locate)
    : variantFindings(text, read, locate);

/** Where differing edits are named. */
interface StepPlace {
  readonly text: string;
  readonly locate: Locate;
}

/** One step per line for the renames the reads do not agree on. */
function differingSteps(edits: readonly Finding[], place: StepPlace, cause: UncertainCause) {
  const byLocation = new Map<string, Finding[]>();
  for (const finding of edits) {
    const location = place.locate(finding.edit?.start ?? finding.offset);
    byLocation.set(location, [...(byLocation.get(location) ?? []), finding]);
  }
  return [...byLocation].map(([location, held]): Finding => {
    const manualStep: ManualStep = {
      kind: "uncertain-make-text",
      location,
      cause,
      renames: renamesOf(held, place.text),
    };
    return { offset: (held[0] as Finding).offset, manualStep };
  });
}

/**
 * The reads that hold each offset, found by binary search over the ranges of all reads sorted
 * by start, with the furthest end up to each, so the walk back stops where no range can hold it.
 */
function readersOf(reads: readonly EmbeddedRead[]): (offset: number) => Set<number> {
  const ranges = reads.flatMap((read, index) => {
    const scripts = [read.script, ...(read.script.variants ?? [])];
    return merged(scripts.flatMap(readRanges)).map(([start, end]) => ({ start, end, index }));
  });
  ranges.sort((left, right) => left.start - right.start);
  const reach: number[] = [];
  for (const [at, { end }] of ranges.entries()) {
    reach.push(Math.max(end, reach[at - 1] ?? end));
  }
  return (offset) => {
    const readers = new Set<number>();
    let at = lastStartedAt(ranges, offset);
    for (; at >= 0 && (reach[at] as number) > offset; at--) {
      const range = ranges[at] as { start: number; end: number; index: number };
      if (offset < range.end) {
        readers.add(range.index);
      }
    }
    return readers;
  };
}

/** The index of the last range that starts at or before `offset`, or -1. */
function lastStartedAt(ranges: readonly { start: number }[], offset: number): number {
  let [low, high] = [0, ranges.length - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((ranges[middle] as { start: number }).start <= offset) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return high;
}

/**
 * The edits each read makes on its own, read once when first asked: with those of the shared
 * pipelines it pastes the stubs of, which are reads of their own, once for all their uses
 * (make-script-reads.ts `sharedReads`).
 */
function ownEditKeys(text: string, reads: readonly EmbeddedRead[], locate: Locate) {
  const indexOf = new Map(reads.map((read, index) => [read.script, index]));
  const alone = new Map<number, Set<string>>();
  const keysOf = (index: number): Set<string> => {
    const read = reads[index] as EmbeddedRead;
    const found = alone.get(index) ?? new Set(ownFindings(text, read, locate).map(editKey));
    alone.set(index, found);
    return found;
  };
  const withBodies = new Map<number, Set<string>>();
  return (index: number): Set<string> => {
    const known = withBodies.get(index);
    if (known !== undefined) {
      return known;
    }
    const { script } = reads[index] as EmbeddedRead;
    const bodies = [script, ...(script.variants ?? [])].flatMap((one) => one.shared ?? []);
    const keys = new Set(keysOf(index));
    for (const at of bodies.flatMap((body) => indexOf.get(body) ?? [])) {
      for (const key of keysOf(at)) {
        keys.add(key);
      }
    }
    withBodies.set(index, keys);
    return keys;
  };
}

/**
 * The findings of make scripts, those with copies per branch merged, and each rename in text
 * that several reads hold kept only where each of them makes it (above). A read is found on its
 * own only when it shares an edited offset with another, once.
 */
export function makeScriptFindings(
  text: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
): Finding[] {
  const plain = reads.filter((read) => read.script.variants === undefined);
  const varied = reads.filter((read) => read.script.variants !== undefined);
  const found = [
    ...embeddedFindings(text, plain, locate),
    ...varied.flatMap((read) => variantFindings(text, read, locate)),
  ];
  if (reads.length < 2) {
    return found;
  }
  const readers = readersOf(reads);
  const ownKeys = ownEditKeys(text, reads, locate);
  const isAgreed = (finding: Finding): boolean => {
    const holders = readers((finding.edit as { start: number }).start);
    return holders.size < 2 || [...holders].every((index) => ownKeys(index).has(editKey(finding)));
  };
  const { steps, agreed, differing } = agreement(found, isAgreed);
  if (differing.length === 0) {
    return found;
  }
  return [...steps, ...agreed, ...differingSteps(differing, { text, locate }, SHARED_CAUSE)];
}
