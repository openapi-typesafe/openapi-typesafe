/**
 * The keys a `--path-params-as-types` template may cover, found without visiting every key under
 * its first text. A key type is assignable to a template only when its first text starts with the
 * template's first text, its last text ends with the template's last text, each inner word of the
 * template is an inner word of the key type (see `innerWords`), and the ends of each text around
 * its separators start and end words of the key type (see `wordTail`, `wordHead`). Sorted lists
 * of first texts, of reversed last texts, of words and of reversed words, and a map of inner
 * words, give for each condition the keys that meet it; only the shortest of them is read.
 * Templates that share their first and last text, such as `/users/{id}/<resource>/{itemId}` on
 * Microsoft Graph or `/a/{x}-v<i>-{y}`, differ in an inner word or a word end, whose keys are few.
 * Only templates whose differing middle text lies in no non-empty word share every list: a text
 * without a separator (`/a/{x}v<i>{y}`) or a differing part of separators only (`/a/{x}-{y}`,
 * `/a/{x}.{y}`). Many of those are checked against each other (ADR-047 has the bound).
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
 * A separator of words: an ASCII code unit that is no letter or digit. Any set of separators
 * keeps the conditions below exact; this one splits `/`, `-`, `.`, `(`, `=` and `,`, which is
 * where the texts of path templates, OData keys among them, differ. Every other code unit is
 * part of a word, so words in other scripts (`/a/{x}/кнвг/{y}`) tell templates apart as well.
 */
const SEPARATOR = /[^0-9A-Za-z\u0080-\uFFFF]/;

/**
 * The inner words of a text: the parts between two of its separators. A key type fits a template
 * only when each text of the template is part of one text of the key type: its first text starts
 * with the template's first, its last ends with the template's last, and the checker finds each
 * other text of the template inside one text of the key type, never across a placeholder. So each
 * inner word of the template, with the separators around it, is an inner word of the key type.
 */
function innerWords(text: string): readonly string[] {
  return text.split(SEPARATOR).slice(1, -1);
}

/** The words of a text after a separator: the parts after each separator, up to the next. */
function words(text: string): readonly string[] {
  return text.split(SEPARATOR).slice(1);
}

/** The words of a text before a separator, reversed: the parts before each separator. */
function reversedWordsBefore(text: string): readonly string[] {
  return text.split(SEPARATOR).slice(0, -1).map(reversed);
}

/**
 * The end of a text of a template after its last separator, or null without one. Each text of
 * the template is part of one text of the key type (see `innerWords`), so this end starts one of
 * the key type's words: `/r5` of `` `/users/${string}/r5${string}` `` needs one `r5...`.
 */
function wordTail(text: string): string | null {
  const parts = text.split(SEPARATOR);
  return parts.length < 2 ? null : (parts[parts.length - 1] as string);
}

/**
 * The start of a text of a template before its first separator, or null without one: it ends one
 * of the key type's words, as `wordTail` starts one. `v5-` of `` `/a/${string}v5-${string}` ``
 * needs one `...v5`.
 */
function wordHead(text: string): string | null {
  const parts = text.split(SEPARATOR);
  return parts.length < 2 ? null : (parts[0] as string);
}

/** The keys with each inner word; a key with a word twice is listed twice. */
function wordIndexOf(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
): ReadonlyMap<string, readonly number[]> {
  const index = new Map<string, number[]>();
  shapesOfKeys.forEach((shapes, keyIndex) => {
    for (const word of shapes.flatMap((shape) => shape.texts.flatMap(innerWords))) {
      const keys = index.get(word) ?? [];
      keys.push(keyIndex);
      index.set(word, keys);
    }
  });
  return index;
}

/** The indexes of the keys: by first text, by reversed last text, by word, by inner word. */
interface KeyIndexes {
  readonly starts: TextIndex;
  readonly reversedEnds: TextIndex;
  readonly wordStarts: TextIndex;
  readonly reversedWordEnds: TextIndex;
  readonly innerWords: ReadonlyMap<string, readonly number[]>;
}

const NO_KEYS: readonly number[] = [];

/**
 * The shortest list that holds every key that may fit the shape: the run of its first text, the
 * run of its last text, the keys of one of its inner words, or the run of words that start with
 * the tail or end with the head of one of its texts.
 */
function shortestRun(indexes: KeyIndexes, target: TemplateShape): Run {
  let shortest = runWithPrefix(indexes.starts, firstText(target));
  const consider = (run: Run) => {
    if (run.end - run.start < shortest.end - shortest.start) {
      shortest = run;
    }
  };
  consider(runWithPrefix(indexes.reversedEnds, reversed(lastText(target))));
  for (const word of target.texts.flatMap(innerWords)) {
    const keyIndexes = indexes.innerWords.get(word) ?? NO_KEYS;
    consider({ keyIndexes, start: 0, end: keyIndexes.length });
  }
  // The last text's tail and the first text's head hold every key of the end and start runs, so
  // their lists are never shorter and are left out.
  for (const tail of target.texts.slice(0, -1).map(wordTail)) {
    if (tail !== null) {
      consider(runWithPrefix(indexes.wordStarts, tail));
    }
  }
  for (const head of target.texts.slice(1).map(wordHead)) {
    if (head !== null) {
      consider(runWithPrefix(indexes.reversedWordEnds, reversed(head)));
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
 * under its first text, over its last text, with one of its inner words, or with a word that
 * starts with the tail or ends with the head of one of its texts.
 */
export function candidateKeys(
  shapesOfKeys: readonly (readonly TemplateShape[])[],
): (targets: readonly TemplateShape[]) => readonly number[] {
  const indexes: KeyIndexes = {
    starts: textIndexOf(shapesOfKeys, (shape) => [firstText(shape)]),
    reversedEnds: textIndexOf(shapesOfKeys, (shape) => [reversed(lastText(shape))]),
    wordStarts: textIndexOf(shapesOfKeys, (shape) => shape.texts.flatMap(words)),
    reversedWordEnds: textIndexOf(shapesOfKeys, (shape) =>
      shape.texts.flatMap(reversedWordsBefore),
    ),
    innerWords: wordIndexOf(shapesOfKeys),
  };
  return (targets) => fittingKeys(shapesOfKeys, indexes, targets);
}
