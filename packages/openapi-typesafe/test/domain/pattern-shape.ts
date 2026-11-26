/**
 * The shape rule of the patterns that the free-text scans search with (url-patterns.ts), so that
 * the count of `ScannedText.find` holds what the regex engine reads, but for a fixed factor
 * (ADR-033). recheck finds patterns whose time grows faster than the input; this rule covers what
 * it does not: a pattern tried at every place of a long text, and a try that reads past where it
 * ends.
 * - A quantifier applies to one character, class or escape, never to a group, so no try
 *   backtracks over a choice of groups (`(?:a|a){0,22}b`).
 * - A bounded quantifier repeats at most `BOUNDED_REPEAT_LIMIT` times.
 * - An unbounded one (`*`, `+`, `{n,}`, also lazy) stands only in a global pattern that is not
 *   sticky, outside any group (so never in a lookaround), alone in its alternative, on a class
 *   that a lookbehind at the start of the alternative refuses (`(?<![a-z])`), and with at most
 *   one character, class or escape after it, which shares no character with the run. A try
 *   enters such a run only at its start and ends at most one character after it, so the tries
 *   of a search read each run a fixed number of times, all before the end of what it counts.
 */

export const BOUNDED_REPEAT_LIMIT = 8;
/** A quantifier at the start of a text: `?`, `*`, `+`, `{n}`, `{n,}` or `{n,m}`, maybe lazy. */
const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;
const UNBOUNDED = /^(?:[*+]|\{\d+,\})/;
const UPPER_BOUND = /(\d+)\}/;
const OPTIONAL = "?";
const ESCAPE = "\\";
const CLASS_START = "[";
const CLASS_END = "]";
const GROUP_START = "(";
const GROUP_END = ")";
const ALTERNATIVE = "|";
/** The group openings, longest first, so `(?<!` is not read as a named group. */
const GROUP_OPENINGS = ["(?<!", "(?<=", "(?:", "(?=", "(?!", "("] as const;
/** The characters a disjointness test tries: the Basic Multilingual Plane. */
const CHARACTER_COUNT = 0x10000;

/** One element of an alternative: an atom or a group, and the quantifier after it. */
interface Token {
  readonly text: string;
  readonly isGroup: boolean;
  readonly body: string;
  readonly quantifier: string;
}

/** The index after the class or the group that starts at `start`. */
function closingEnd(source: string, start: number): number {
  let depth = 0;
  for (let index = start; index < source.length; index++) {
    const character = source.charAt(index);
    if (character === ESCAPE) {
      index++;
    } else if (character === CLASS_START && source.charAt(start) === GROUP_START) {
      index = closingEnd(source, index) - 1;
    } else if (character === CLASS_END && source.charAt(start) === CLASS_START) {
      return index + 1;
    } else if (character === GROUP_START || character === GROUP_END) {
      depth += character === GROUP_START ? 1 : -1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return source.length;
}

/** The token that starts at `index` of `source`, and the index after it. */
function tokenAt(source: string, index: number): [Token, number] {
  const character = source.charAt(index);
  let end = index + (character === ESCAPE ? 2 : 1);
  if (character === CLASS_START || character === GROUP_START) {
    end = closingEnd(source, index);
  }
  const text = source.slice(index, end);
  const quantifier = QUANTIFIER.exec(source.slice(end))?.[0] ?? "";
  const opening = GROUP_OPENINGS.find((open) => text.startsWith(open)) ?? "";
  const isGroup = character === GROUP_START;
  const body = isGroup ? text.slice(opening.length, -1) : "";
  return [{ text, isGroup, body, quantifier }, end + quantifier.length];
}

/** The alternatives of `source` at its top level, each as its tokens. */
function alternativesOf(source: string): Token[][] {
  const alternatives: Token[][] = [[]];
  for (let index = 0; index < source.length; ) {
    if (source.charAt(index) === ALTERNATIVE) {
      alternatives.push([]);
      index++;
      continue;
    }
    const [token, next] = tokenAt(source, index);
    alternatives.at(-1)?.push(token);
    index = next;
  }
  return alternatives;
}

/** Whether no character matches both classes (or characters) with the pattern's flags. */
export function areDisjoint(first: string, second: string, flags: string): boolean {
  const ignoreCase = flags.includes("i") ? "i" : "";
  const [one, other] = [new RegExp(first, ignoreCase), new RegExp(second, ignoreCase)];
  for (let code = 0; code < CHARACTER_COUNT; code++) {
    const character = String.fromCharCode(code);
    if (one.test(character) && other.test(character)) {
      return false;
    }
  }
  return true;
}

/** Whether the unbounded run at `index` of `alternative` is one a try enters only at its start. */
function isGuardedRun(pattern: RegExp, alternative: readonly Token[], index: number): boolean {
  const run = alternative[index] as Token;
  const after = alternative.slice(index + 1);
  const unbounded = alternative.filter((token) => UNBOUNDED.test(token.quantifier));
  const next = after[0];
  const isNextFit =
    next === undefined ||
    (after.length === 1 &&
      !next.isGroup &&
      next.quantifier === "" &&
      areDisjoint(run.text, next.text, pattern.flags));
  return (
    pattern.global &&
    !pattern.sticky &&
    run.text.startsWith(CLASS_START) &&
    unbounded.length === 1 &&
    alternative[0]?.text === `(?<!${run.text})` &&
    isNextFit
  );
}

/** What the rule refuses in the quantifier of `token`, given where it stands. */
function quantifierViolation(token: Token, isTopRun: boolean): string | undefined {
  if (token.quantifier === "") {
    return undefined;
  }
  if (token.isGroup) {
    return `a quantified group: ${token.text}${token.quantifier}`;
  }
  if (UNBOUNDED.test(token.quantifier)) {
    return isTopRun ? undefined : `an unguarded run: ${token.text}${token.quantifier}`;
  }
  const bound = token.quantifier.startsWith(OPTIONAL)
    ? 1
    : Number(UPPER_BOUND.exec(token.quantifier)?.[1]);
  const isTooLong = bound > BOUNDED_REPEAT_LIMIT;
  return isTooLong ? `a long bounded repeat: ${token.text}${token.quantifier}` : undefined;
}

/** What the rule refuses in `source`, a pattern's source or a group's body at `depth`. */
function violationsIn(pattern: RegExp, source: string, depth: number): string[] {
  return alternativesOf(source).flatMap((alternative) =>
    alternative.flatMap((token, index) => {
      const isRun = UNBOUNDED.test(token.quantifier);
      const isTopRun = isRun && depth === 0 && isGuardedRun(pattern, alternative, index);
      const own = quantifierViolation(token, isTopRun);
      const inner = token.isGroup ? violationsIn(pattern, token.body, depth + 1) : [];
      return own === undefined ? inner : [own, ...inner];
    }),
  );
}

/** Everything the shape rule refuses in `pattern`, each with the part it refuses. */
export function shapeViolations(pattern: RegExp): string[] {
  return violationsIn(pattern, pattern.source, 0);
}
