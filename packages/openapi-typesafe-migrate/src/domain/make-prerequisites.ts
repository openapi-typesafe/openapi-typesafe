import { appendAll } from "./list-append.js";
import type { MakeRule } from "./make-lines.js";

/**
 * The rules of a Makefile by the prerequisites they list as written, made when a value first
 * asks (ADR-048, seventeenth to twentieth reviews): a literal prerequisite is looked up, a pattern
 * matched, and a rule whose list has a reference may need any target. A pattern matches a name
 * that starts with its prefix and ends with its suffix, so each side is found through an index:
 * the patterns by their suffix, which a name looks up by each of its own suffixes, and the
 * literal names sorted from their end, where the names that end with a suffix are one range.
 * A Makefile of many pattern rules then reads each in about log time, not against all the others
 * (the twentieth review found that quadratic). Make unquotes `\%` only where it looks for a
 * pattern: a prerequisite of a rule with no pattern target keeps its backslash (GNU make 4.4.1
 * builds `t: x\%0.o` with `%\%0.o:`, stem `x`), while a pattern rule's prerequisites and a
 * rule's targets are read with `readTarget` (round 20).
 */

const PATTERN = "%";
const BACKSLASH = "\\";
/** A reference in a written target: make expands it to names the tool does not know. */
export const REFERENCE = "$";

/** A written target as make reads it: its text up to the pattern `%`, and the text after it. */
export interface ReadTarget {
  readonly prefix: string;
  /** The text after the pattern `%`, or undefined when the target has no pattern. */
  readonly suffix: string | undefined;
}

/**
 * A written target read as make reads it: a backslash before a `%` quotes it, backslashes before
 * a `%` are halved, and the text after the pattern `%` is kept as written. Each `%` counts the
 * backslashes of its own run, so the work is linear in the text.
 */
export function readTarget(written: string): ReadTarget {
  const parts: string[] = [];
  let copied = 0;
  for (let at = written.indexOf(PATTERN); at !== -1; at = written.indexOf(PATTERN, at + 1)) {
    let backslashes = 0;
    while (at - backslashes - 1 >= copied && written[at - backslashes - 1] === BACKSLASH) {
      backslashes++;
    }
    parts.push(written.slice(copied, at - backslashes), BACKSLASH.repeat(backslashes >> 1));
    copied = at + PATTERN.length;
    if (backslashes % 2 === 0) {
      return { prefix: parts.join(""), suffix: written.slice(copied) };
    }
    parts.push(PATTERN);
  }
  parts.push(written.slice(copied));
  return { prefix: parts.join(""), suffix: undefined };
}

/** Whether a read pattern matches a name: one character or more for its `%`. */
export const patternMatches = ({ prefix, suffix = "" }: ReadTarget, name: string): boolean =>
  name.length > prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix);

const DIRECTORY_SEPARATOR = "/";

/** Whether a read pattern names a folder: has a `/` before or after its `%`. */
export const hasDirectory = ({ prefix, suffix = "" }: ReadTarget): boolean =>
  prefix.includes(DIRECTORY_SEPARATOR) || suffix.includes(DIRECTORY_SEPARATOR);

/** A file name without its folders: `d/xa.o` is `xa.o`. */
export const fileNameOf = (name: string): string =>
  name.slice(name.lastIndexOf(DIRECTORY_SEPARATOR) + 1);

/**
 * Whether a pattern rule's target or prerequisite pattern matches a name as make's implicit rule
 * search does (ADR-048, twenty-first review): a pattern with no `/` is compared with the name's
 * last part, its folders taken off first (GNU make manual, "How Patterns Match"; GNU make 4.4.1
 * builds `d/xa.o` with `x%.o:`). A pattern-specific variable matches the whole name instead
 * (`x%.o: P = 1` does not reach `d/xa.o`), as `patternMatches` reads it.
 */
export const ruleMatches = (read: ReadTarget, name: string): boolean =>
  patternMatches(read, hasDirectory(read) ? name : fileNameOf(name));

/** A prerequisite written with a pattern, read, and the targets of its rule. */
interface PatternPrerequisite {
  readonly read: ReadTarget;
  readonly targets: readonly string[];
}

/** A literal prerequisite, by its name read from the end. */
interface ReversedName {
  readonly reversed: string;
  readonly name: string;
}

export interface PrerequisiteIndex {
  readonly literal: ReadonlyMap<string, readonly string[]>;
  readonly patternsBySuffix: ReadonlyMap<string, readonly PatternPrerequisite[]>;
  readonly patterns: readonly PatternPrerequisite[];
  readonly reversed: readonly ReversedName[];
  readonly anyNeeding: readonly string[];
}

const reverse = (text: string): string => [...text].reverse().join("");

/** Adds items to the list of a key, in place. */
function appendTo<T>(map: Map<string, T[]>, key: string, items: readonly T[]): void {
  const known = map.get(key);
  if (known === undefined) {
    map.set(key, [...items]);
  } else {
    appendAll(known, items);
  }
}

/** The rules' prerequisites, indexed (above). */
export function prerequisiteIndex(rules: readonly MakeRule[]): PrerequisiteIndex {
  const literal = new Map<string, string[]>();
  const patternsBySuffix = new Map<string, PatternPrerequisite[]>();
  const patterns: PatternPrerequisite[] = [];
  const anyNeeding: string[] = [];
  for (const { prerequisites, targets } of rules) {
    const isPatternRule = targets.some((target) => readTarget(target).suffix !== undefined);
    for (const written of new Set(prerequisites)) {
      const read = readTarget(written);
      if (written.includes(REFERENCE)) {
        appendAll(anyNeeding, targets);
      } else if (read.suffix !== undefined) {
        const pattern = { read, targets };
        patterns.push(pattern);
        appendTo(patternsBySuffix, read.suffix, [pattern]);
      } else {
        appendTo(literal, isPatternRule ? read.prefix : written, targets);
      }
    }
  }
  const reversed = [...literal.keys()].map((name) => ({ reversed: reverse(name), name }));
  reversed.sort((left, right) => (left.reversed < right.reversed ? -1 : 1));
  return { literal, patternsBySuffix, patterns, reversed, anyNeeding: [...new Set(anyNeeding)] };
}

/** The pattern prerequisites that match a name: those of each suffix the name ends with. */
export function patternsMatching(index: PrerequisiteIndex, name: string): PatternPrerequisite[] {
  if (name.includes(REFERENCE)) {
    return [...index.patterns];
  }
  const found: PatternPrerequisite[] = [];
  for (let at = 0; at <= name.length; at++) {
    const candidates = index.patternsBySuffix.get(name.slice(at)) ?? [];
    appendAll(
      found,
      candidates.filter(({ read }) => ruleMatches(read, name)),
    );
  }
  return found;
}

/** The first index of the sorted names whose reversed text is not before `key`. */
function firstFrom(names: readonly ReversedName[], key: string): number {
  let low = 0;
  let high = names.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((names[middle] as ReversedName).reversed < key) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The literal prerequisites a read pattern matches: the names that end with its suffix. */
export function literalsMatching(index: PrerequisiteIndex, read: ReadTarget): string[] {
  const key = reverse(read.suffix ?? "");
  const found: string[] = [];
  const { reversed } = index;
  for (let at = firstFrom(reversed, key); at < reversed.length; at++) {
    const { reversed: text, name } = reversed[at] as ReversedName;
    if (!text.startsWith(key)) {
      break;
    }
    if (ruleMatches(read, name)) {
      found.push(name);
    }
  }
  return found;
}
