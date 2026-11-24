/**
 * The keys a `--path-params-as-types` template may cover, found without visiting every key under
 * its first text. A key type is assignable to a template only when its first text starts with the
 * template's first text, its last text ends with the template's last text, and each inner segment
 * of the template is an inner segment of the key type (see `innerSegments`), and the end of each
 * text after its last slash starts a segment of the key type (see `segmentTail`). Sorted
 * lists of first texts, of reversed last texts and of segments, and a map of inner segments, give
 * for each condition the keys that meet it; only the shortest of them is read. Templates that
 * share their first and last text, such as `/users/{id}/<resource>/{itemId}` on Microsoft Graph,
 * differ in an inner segment or a segment start, whose keys are few.
 */

import type { TemplateShape } from "./template-key-match.js";

/** Texts of each shape of each key, sorted in code unit order, with the key of each. */
interface TextIndex {
  readonly texts: readonly string[];
  readonly keyIndexes: readonly number[];
}

/** A run of a list of key indexes: the positions `start .. end - 1`. */
interface Run {
  readonly keyIndexes: readonly number[];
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
  textsOf: (shape: TemplateShape) => readonly string[],
): TextIndex {
  const entries = shapesOfKeys.flatMap((shapes, keyIndex) =>
    shapes.flatMap((shape) => textsOf(shape).map((text) => ({ text, keyIndex }))),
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
  return { keyIndexes: index.keyIndexes, start, end };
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

/**
 * The inner segments of a text: the parts between two of its slashes. A key type fits a template
 * only when each text of the template is part of one text of the key type: its first text starts
 * with the template's first, its last ends with the template's last, and the checker finds each
 * other text of the template inside one text of the key type, never across a placeholder. So each
 * inner segment of the template is an inner segment of the key type too.
 */
function innerSegments(text: string): readonly string[] {
  return text.split("/").slice(1, -1);
}

/** The segments of a text: the parts after each of its slashes, each one up to the next. */
function segments(text: string): readonly string[] {
  return text.split("/").slice(1);
}

/**
 * The end of a text of a template after its last slash, or null without a slash. Each text of the
 * template is part of one text of the key type (see `innerSegments`), so this end starts one of
 * the key type's segments: `/r5-` of `` `/users/${string}/r5-${string}` `` needs one `r5-...`.
 */
function segmentTail(text: string): string | null {
  const slash = text.lastIndexOf("/");
  return slash < 0 ? null : text.slice(slash + 1);
}

/** The keys with each inner segment; a key with a segment twice is listed twice. */
function segmentIndexOf(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
): ReadonlyMap<string, readonly number[]> {
  const index = new Map<string, number[]>();
  shapesOfKeys.forEach((shapes, keyIndex) => {
    for (const segment of shapes.flatMap((shape) => shape.texts.flatMap(innerSegments))) {
      const keys = index.get(segment) ?? [];
      keys.push(keyIndex);
      index.set(segment, keys);
    }
  });
  return index;
}

/** The indexes of the keys: by first text, by reversed last text, by segment, by inner segment. */
interface KeyIndexes {
  readonly starts: TextIndex;
  readonly reversedEnds: TextIndex;
  readonly segmentStarts: TextIndex;
  readonly segments: ReadonlyMap<string, readonly number[]>;
}

const NO_KEYS: readonly number[] = [];

/**
 * The shortest list that holds every key that may fit the shape: the run of its first text, the
 * run of its last text, the keys of one of its inner segments, or the run of segments that start
 * with the tail of one of its texts.
 */
function shortestRun(indexes: KeyIndexes, target: TemplateShape): Run {
  let shortest = runWithPrefix(indexes.starts, firstText(target));
  const consider = (run: Run) => {
    if (run.end - run.start < shortest.end - shortest.start) {
      shortest = run;
    }
  };
  consider(runWithPrefix(indexes.reversedEnds, reversed(lastText(target))));
  for (const segment of target.texts.flatMap(innerSegments)) {
    const keyIndexes = indexes.segments.get(segment) ?? NO_KEYS;
    consider({ keyIndexes, start: 0, end: keyIndexes.length });
  }
  for (const tail of target.texts.map(segmentTail)) {
    if (tail !== null) {
      consider(runWithPrefix(indexes.segmentStarts, tail));
    }
  }
  return shortest;
}

/** The keys of the shortest list of each shape that pass both text conditions, in key order. */
function fittingKeys(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
  indexes: KeyIndexes,
  targets: readonly TemplateShape[],
): readonly number[] {
  const found = new Set<number>();
  for (const { keyIndexes, start, end } of targets.map((target) => shortestRun(indexes, target))) {
    for (let at = start; at < end; at += 1) {
      found.add(keyIndexes[at] as number);
    }
  }
  const fits = (keyIndex: number) =>
    (shapesOfKeys[keyIndex] as readonly TemplateShape[]).some((source) =>
      targets.some((target) => canFit(source, target)),
    );
  return [...found].filter(fits).sort((left, right) => left - right);
}

/**
 * For the shapes of a template, the keys that may be assignable to one of them, in key order. The
 * work for a template is a few binary searches and one pass over its shortest list: the keys
 * under its first text, over its last text, with one of its inner segments, or with a segment
 * that starts with the tail of one of its texts.
 */
export function candidateKeys(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
): (targets: readonly TemplateShape[]) => readonly number[] {
  const indexes: KeyIndexes = {
    starts: textIndexOf(shapesOfKeys, (shape) => [firstText(shape)]),
    reversedEnds: textIndexOf(shapesOfKeys, (shape) => [reversed(lastText(shape))]),
    segmentStarts: textIndexOf(shapesOfKeys, (shape) => shape.texts.flatMap(segments)),
    segments: segmentIndexOf(shapesOfKeys),
  };
  return (targets) => fittingKeys(shapesOfKeys, indexes, targets);
}
