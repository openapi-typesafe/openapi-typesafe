import type { Finding, Locate } from "./argument-findings.js";
import { type HeaderNames, type RecipeLine, recipeLines } from "./make-header-names.js";
import type { TextRange } from "./make-line-text.js";
import { readMakeLines } from "./make-lines.js";
import type { ManualStep } from "./migration-findings.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The findings of one Makefile text against the header names of the Makefile that reads it
 * (make-header-names.ts), so that a value a rule header may name never changes apart from its
 * target, nor its uses apart from it (rounds 24 and 25):
 *
 * - an edit in the value of a header name becomes the step for the old name at the value;
 * - an edit in the value of a frozen name becomes a step at the value (`flags-in-variable` for
 *   a flag);
 * - the edits of a recipe line that runs a frozen name, or an automatic variable of a rule whose
 *   header names a kept one, become one step at the line, with the old flags it keeps;
 * - a rule header that writes the old name, where a value is kept, gets a step too.
 *
 * Each edit is looked up by a binary search of sorted ranges, so a file costs its findings and
 * its lines, not their product.
 */

/** What a file's findings are checked against: the header names of the Makefile reading it. */
export interface HeaderContext {
  readonly header: HeaderNames;
  readonly locate: Locate;
}

/** A range of the text and what an edit inside it becomes. */
interface FrozenRange extends TextRange {
  readonly kind: "header-value" | "frozen-value" | "recipe-line";
  /** The variable whose value the range is. */
  readonly name?: string;
}

const NO_RANGE = -1;

/** The index of the range of the sorted, disjoint `ranges` that holds `offset`, or NO_RANGE. */
function rangeAt(ranges: readonly TextRange[], offset: number): number {
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    [low, high] = (ranges[middle]?.start ?? 0) <= offset ? [middle + 1, high] : [low, middle];
  }
  const found = ranges[low - 1];
  return found !== undefined && offset < found.end ? low - 1 : NO_RANGE;
}

/** Whether a recipe line keeps its words: it runs a frozen name or a kept header's file. */
const isFrozenLine = (line: RecipeLine, frozen: ReadonlySet<string>): boolean =>
  line.isKeptHeaderRun || [...line.names].some((name) => frozen.has(name));

/** The ranges of `text` whose edits become steps (above), sorted by their start. */
function frozenRanges(text: string, header: HeaderNames): FrozenRange[] {
  const isHeaderText = text.includes(GENERATOR_COMMAND);
  const values = readMakeLines(text).assignments.flatMap(
    ({ name, valueStart, valueEnd }): FrozenRange[] => {
      const range = { start: valueStart, end: valueEnd, name };
      if (isHeaderText && (header.isAny || header.names.has(name))) {
        return [{ ...range, kind: "header-value" }];
      }
      return header.frozen.has(name) ? [{ ...range, kind: "frozen-value" }] : [];
    },
  );
  const lines = header.frozen.size === 0 ? [] : recipeLines(text, header.kept);
  const frozen = lines
    .filter((line) => isFrozenLine(line, header.frozen))
    .map(({ start, end }): FrozenRange => ({ start, end, kind: "recipe-line" }));
  return [...values, ...frozen].sort((left, right) => left.start - right.start);
}

/** The step an edit in a value becomes: the old name's, or the flags' for a renamed flag. */
function valueStep(finding: Finding, range: FrozenRange, locate: Locate): Finding {
  const { offset, change } = finding;
  const location = locate(offset);
  const manualStep: ManualStep =
    range.kind === "frozen-value" && change?.kind === "flag-renamed"
      ? { kind: "flags-in-variable", location, variable: `$(${range.name})`, flags: [change.from] }
      : { kind: "old-name-in-command", location, word: GENERATOR_COMMAND };
  return { offset, manualStep };
}

/** The one step of a frozen recipe line, with the old flags its edits would have renamed. */
function lineStep(findings: readonly Finding[], locate: Locate): Finding {
  const offset = findings[0]?.offset ?? 0;
  const flags = findings.flatMap(({ change }) =>
    change?.kind === "flag-renamed" ? [change.from] : [],
  );
  const kept = flags.length === 0 ? {} : { keptFlags: [...new Set(flags)] };
  const location = locate(offset);
  return {
    offset,
    manualStep: { kind: "old-name-in-command", location, word: GENERATOR_COMMAND, ...kept },
  };
}

/**
 * The steps at the rule headers of `text` that write the old name where a kept value may name
 * the same file (`openapi-typescript:` beside `gen: $(N)`): the header and the value change
 * together, by hand, whichever file of the Makefile holds each.
 */
function keptTargetSteps(text: string, header: HeaderNames, locate: Locate): Finding[] {
  if (header.kept.size === 0 || !text.includes(GENERATOR_COMMAND)) {
    return [];
  }
  return readMakeLines(text)
    .rules.filter((rule) =>
      [...rule.targets, ...rule.prerequisites].some((word) => word.includes(GENERATOR_COMMAND)),
    )
    .map(({ start }) => ({
      offset: start,
      manualStep: { kind: "old-name-in-command", location: locate(start), word: GENERATOR_COMMAND },
    }));
}

/** The findings of a Makefile's text with the edits of frozen places turned into steps (above). */
export function headerNameFindings(
  text: string,
  findings: readonly Finding[],
  context: HeaderContext,
): Finding[] {
  const { header, locate } = context;
  if (header.names.size === 0 && !header.isAny && header.frozen.size === 0) {
    return [...findings];
  }
  const ranges = frozenRanges(text, header);
  const kept: Finding[] = [];
  const byLine = new Map<number, Finding[]>();
  for (const finding of findings) {
    const index = finding.edit === undefined ? NO_RANGE : rangeAt(ranges, finding.edit.start);
    const range = ranges[index];
    if (range === undefined) {
      kept.push(finding);
    } else if (range.kind === "recipe-line") {
      const line = byLine.get(index) ?? [];
      line.push(finding);
      byLine.set(index, line);
    } else {
      kept.push(valueStep(finding, range, locate));
    }
  }
  const lines = [...byLine.values()].map((line) => lineStep(line, locate));
  return [...kept, ...lines, ...keptTargetSteps(text, header, locate)];
}
