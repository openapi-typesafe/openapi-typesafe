import { appendAll } from "./list-append.js";
import type { WildcardStep } from "./wildcard-steps.js";

/**
 * A wildcard word of a Makefile as steps that match whole names (wildcard-steps.ts), read as
 * make's `glob` reads it: `*` and `?` within one name, `[…]` a class, `\` makes the next
 * character plain, and no wildcard at the start of a name matches the `.` of a hidden name.
 */

const SEPARATOR = "/";
const ESCAPE = "\\";
const ANY_NAME = "*";
const ANY_CHARACTER = "?";
const CLASS_START = "[";
const CLASS_END = "]";
const CLASS_NEGATIONS: ReadonlySet<string> = new Set(["!", "^"]);
const RANGE = "-";
/** The character that starts a hidden name, which no wildcard at the start of a name matches. */
const HIDDEN_START = ".";

/** What one item of a bracket class takes: one character, or a range of them. */
type ClassItem = { readonly low: number; readonly high: number };

const codeOf = (char: string): number => char.codePointAt(0) ?? 0;

/** The items of a class from its characters: `a-z` is a range, a `-` at either end is itself. */
function classItems(members: readonly string[]): ClassItem[] {
  const items: ClassItem[] = [];
  for (let index = 0; index < members.length; index++) {
    const low = codeOf(members[index] as string);
    const isRange = members[index + 1] === RANGE && index + 2 < members.length;
    const high = isRange ? codeOf(members[index + 2] as string) : low;
    items.push({ low, high });
    index += isRange ? 2 : 0;
  }
  return items;
}

/**
 * Class forms that make's own glob and glibc's read differently, or that the tool does not model:
 * a `]` right after the `[` or its negation (`[]a]`, `[!]]`), a backslash in a class (`[\]]`,
 * `[a\-z]`), and a `[` in a class (`[[:alpha:]]`, `[[.a.]]`, `[[=a=]]`).
 */
const UNMODELLED_IN_CLASS: ReadonlySet<string> = new Set([ESCAPE, CLASS_START]);

/**
 * A bracket class from `[` at `start`, as a step and the index after it; "literal" when it is no
 * class and the `[` is itself; or "unknown" for a form the tool does not model exactly.
 */
function bracketClass(
  pattern: readonly string[],
  start: number,
): { step: WildcardStep; next: number } | "literal" | "unknown" {
  let index = start + 1;
  const isNegated = CLASS_NEGATIONS.has(pattern[index] ?? "");
  index += isNegated ? 1 : 0;
  if (pattern[index] === CLASS_END) {
    return "unknown";
  }
  const members: string[] = [];
  for (; index < pattern.length && pattern[index] !== CLASS_END; index++) {
    if (pattern[index] === SEPARATOR) {
      return "literal";
    }
    if (UNMODELLED_IN_CLASS.has(pattern[index] as string)) {
      return "unknown";
    }
    members.push(pattern[index] as string);
  }
  if (index >= pattern.length) {
    // An unclosed `[` is itself; glob implementations disagree on the other wildcards of such
    // a word, so one with another wildcard is not modelled.
    const others = [...pattern.slice(0, start), ...pattern.slice(start + 1)];
    return others.some(isWildcardCharacter) ? "unknown" : "literal";
  }
  const items = classItems(members);
  const isMember = (char: string): boolean =>
    items.some(({ low, high }) => codeOf(char) >= low && codeOf(char) <= high);
  // A negated class matches no `/` in glob, which never comes up: names are matched one by one.
  const accepts = (char: string): boolean => isMember(char) !== isNegated;
  return { step: { kind: "one", accepts }, next: index + 1 };
}

const isNotSeparator = (char: string): boolean => char !== SEPARATOR;
const isWildcardCharacter = (char: string): boolean =>
  char === ANY_NAME || char === ANY_CHARACTER || char === CLASS_START;
const NOT_HIDDEN: WildcardStep = { kind: "next-is-not", char: HIDDEN_START };

/**
 * The steps of one character of a wildcard word at `index` and the index after it, or undefined
 * for a form the tool does not model.
 */
function piece(
  pattern: readonly string[],
  index: number,
): { steps: WildcardStep[]; next: number } | undefined {
  const char = pattern[index] as string;
  const isNameStart = index === 0 || pattern[index - 1] === SEPARATOR;
  const hidden = isNameStart ? [NOT_HIDDEN] : [];
  const plain = (written: string): WildcardStep => ({
    kind: "one",
    accepts: (other) => other === written,
  });
  if (char === ESCAPE && index + 1 < pattern.length) {
    return { steps: [plain(pattern[index + 1] as string)], next: index + 2 };
  }
  if (char === ANY_NAME || char === ANY_CHARACTER) {
    const kind = char === ANY_NAME ? "run" : "one";
    return { steps: [...hidden, { kind, accepts: isNotSeparator }], next: index + 1 };
  }
  const found = char === CLASS_START ? bracketClass(pattern, index) : "literal";
  if (found === "unknown") {
    return undefined;
  }
  return found === "literal"
    ? { steps: [plain(char)], next: index + 1 }
    : { steps: [...hidden, found.step], next: found.next };
}

/**
 * The steps of a wildcard word, given one character per item, which match whole paths, or
 * undefined for a word with a form the tool does not model (`UNMODELLED_IN_CLASS`).
 */
export function wildcardSteps(pattern: readonly string[]): WildcardStep[] | undefined {
  const steps: WildcardStep[] = [];
  for (let index = 0; index < pattern.length; ) {
    const found = piece(pattern, index);
    if (found === undefined) {
      return undefined;
    }
    appendAll(steps, found.steps);
    index = found.next;
  }
  return steps;
}
