/**
 * The keys a `--path-params-as-types` template may cover, found without visiting every key under
 * its first text. A key type is assignable to a template only when its first text starts with the
 * template's first text and its last text ends with the template's last text (both branches of
 * `isAssignableToTemplate`). A sorted list of first texts and one of reversed last texts turn each
 * condition into one run of a list, found by binary search. Only the shorter run is read, so a
 * template whose last text no other key ends with costs a search, not a pass over every path
 * under a shared first text such as `/users/`.
 */

import type { TemplateShape } from "./template-key-match.js";

/** One text of each shape of each key, sorted in code unit order, with the key of each. */
interface TextIndex {
  readonly texts: readonly string[];
  readonly keyIndexes: readonly number[];
}

/** A run of a text index: the positions `start .. end - 1`. */
interface Run {
  readonly index: TextIndex;
  readonly start: number;
  readonly end: number;
}

/** Code unit order: in it the strings that start with one prefix are adjacent. */
function compareCodeUnits(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function textIndexOf(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
  textOf: (shape: TemplateShape) => string,
): TextIndex {
  const entries = shapesOfKeys.flatMap((shapes, keyIndex) =>
    shapes.map((shape) => ({ text: textOf(shape), keyIndex })),
  );
  entries.sort((left, right) => compareCodeUnits(left.text, right.text));
  return {
    texts: entries.map((entry) => entry.text),
    keyIndexes: entries.map((entry) => entry.keyIndex),
  };
}

/** The first position whose text is not before the predicate's boundary; texts are sorted. */
function firstPosition(texts: readonly string[], isBefore: (text: string) => boolean): number {
  let low = 0;
  let high = texts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isBefore(texts[middle] as string)) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The run of the texts that start with the prefix: they follow the texts before it. */
function runWithPrefix(index: TextIndex, prefix: string): Run {
  const start = firstPosition(index.texts, (text) => text < prefix);
  const end = firstPosition(index.texts, (text) => text < prefix || text.startsWith(prefix));
  return { index, start, end };
}

function runLength(runs: readonly Run[]): number {
  return runs.reduce((total, run) => total + run.end - run.start, 0);
}

/** A text with its code units in reverse order: a suffix of a text is a prefix of this. */
function reversed(text: string): string {
  return text.split("").reverse().join("");
}

function firstText(shape: TemplateShape): string {
  return shape.texts[0] as string;
}

function lastText(shape: TemplateShape): string {
  return shape.texts[shape.texts.length - 1] as string;
}

/** Whether a key type passes both text conditions of a template; the scan decides the rest. */
function canFit(source: TemplateShape, target: TemplateShape): boolean {
  return (
    firstText(source).startsWith(firstText(target)) && lastText(source).endsWith(lastText(target))
  );
}

/** The two indexes of the keys: by first text, and by reversed last text. */
interface EndTextIndexes {
  readonly starts: TextIndex;
  readonly reversedEnds: TextIndex;
}

/** The runs of one condition for every shape of the template, the shorter set of the two. */
function shorterRuns(indexes: EndTextIndexes, targets: readonly TemplateShape[]): readonly Run[] {
  const byStart = targets.map((target) => runWithPrefix(indexes.starts, firstText(target)));
  const byEnd = targets.map((target) =>
    runWithPrefix(indexes.reversedEnds, reversed(lastText(target))),
  );
  return runLength(byStart) <= runLength(byEnd) ? byStart : byEnd;
}

/** The keys of the shorter runs that pass both text conditions, in key order. */
function fittingKeys(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
  indexes: EndTextIndexes,
  targets: readonly TemplateShape[],
): readonly number[] {
  const found = new Set<number>();
  for (const { index, start, end } of shorterRuns(indexes, targets)) {
    for (let at = start; at < end; at += 1) {
      found.add(index.keyIndexes[at] as number);
    }
  }
  const fits = (keyIndex: number) =>
    (shapesOfKeys[keyIndex] as readonly TemplateShape[]).some((source) =>
      targets.some((target) => canFit(source, target)),
    );
  return [...found].filter(fits).sort((left, right) => left - right);
}

/**
 * For the shapes of a template, the keys that may be assignable to one of them, in key order.
 * Templates of one first and last text are common (`/users/{id}/…` on Microsoft Graph), so each
 * list is found once.
 */
export function candidateKeys(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
): (targets: readonly TemplateShape[]) => readonly number[] {
  const indexes: EndTextIndexes = {
    starts: textIndexOf(shapesOfKeys, firstText),
    reversedEnds: textIndexOf(shapesOfKeys, (shape) => reversed(lastText(shape))),
  };
  const lists = new Map<string, readonly number[]>();
  return (targets) => {
    const key = JSON.stringify(targets.map((target) => [firstText(target), lastText(target)]));
    let candidates = lists.get(key);
    if (candidates === undefined) {
      candidates = fittingKeys(shapesOfKeys, indexes, targets);
      lists.set(key, candidates);
    }
    return candidates;
  };
}
