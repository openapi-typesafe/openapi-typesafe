import { maskedExpansion } from "./expansion-masks.js";
import {
  BACKSLASH,
  BACKTICK,
  expansionPart,
  SUBSTITUTION_OPEN,
  substitutionScan,
  wordPart,
} from "./shell-word-parts.js";

/** The text inside a command substitution: where it starts in the scanned text, and the text. */
export interface SubstitutionText {
  readonly start: number;
  readonly text: string;
}

/**
 * The text inside the closed command substitution at `start`, without `$(` or `` ` `` and its
 * close, and where it ends; undefined for none there. One that nothing closes is a syntax error,
 * so the shell runs none of its commands, and its text is not read again.
 */
function substitutionAt(
  raw: string,
  start: number,
): { found?: SubstitutionText; end: number } | undefined {
  const scan = substitutionScan(raw, start);
  if (scan === undefined) {
    return undefined;
  }
  const open = raw[start] === BACKTICK ? BACKTICK.length : SUBSTITUTION_OPEN.length;
  const text = raw.slice(start + open, scan.end - 1);
  return scan.isClosed
    ? { found: { start: start + open, text }, end: scan.end }
    : { end: scan.end };
}

/** The substitutions inside the double-quoted part from `start` to `end`. */
function quotedSubstitutions(raw: string, start: number, end: number): SubstitutionText[] {
  const found: SubstitutionText[] = [];
  for (let index = start + 1; index < end; index++) {
    const substitution = substitutionAt(raw, index);
    if (substitution !== undefined) {
      found.push(...(substitution.found === undefined ? [] : [substitution.found]));
      index = substitution.end - 1;
    } else if (raw[index] === BACKSLASH) {
      index++;
    }
  }
  return found;
}

/**
 * The closed command substitutions of a word as written, outside single quotes and in double
 * quotes: the shell runs the text of each as commands of their own. Nested ones are found when
 * that text is read as commands.
 */
export function wordSubstitutions(raw: string): SubstitutionText[] {
  const found: SubstitutionText[] = [];
  for (let index = 0; index < raw.length; ) {
    const part = wordPart(raw, index);
    const substitution = substitutionAt(raw, index);
    if (substitution?.found !== undefined) {
      found.push(substitution.found);
    } else if (raw[index] === DOUBLE_QUOTE) {
      found.push(...quotedSubstitutions(raw, index, part.end));
    }
    index = part.end;
  }
  return found;
}

const DOLLAR = "$";

/**
 * A word's value with each shell expansion in it (`$(…)`, `` `…` ``, `${…}`, `$((…))`) masked as
 * one expansion of the same length (expansion-masks.ts), as a make expansion is: the rules of
 * old-package-words.ts then read every glued form the same way.
 */
export function maskedWordExpansions(value: string): string {
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    const part = char === DOLLAR || char === BACKTICK ? expansionPart(value, index) : undefined;
    if (part !== undefined) {
      parts.push(value.slice(copiedUpTo, index), maskedExpansion(part.end - index));
      copiedUpTo = part.end;
      index = part.end - 1;
    }
  }
  parts.push(value.slice(copiedUpTo));
  return parts.join("");
}

const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);
const DOUBLE_QUOTE = '"';
/**
 * A parameter without braces: a name, one digit, or one special character (POSIX 2.5). `$$` is
 * left out: in a Makefile's text it is make's escape of the shell's `$` (`$$GEN`).
 */
const PARAMETER_RE = /\$(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!-])/g;

/** Text of one part of a word with its expansions and its parameters masked. */
const maskedPart = (text: string): string =>
  maskedWordExpansions(text).replace(PARAMETER_RE, (parameter) =>
    maskedExpansion(parameter.length),
  );

/**
 * A word as the rules of old-package-words.ts read it: its value, with each shell expansion
 * masked inside the part it is written in. A quote ends a parameter's name, so
 * `"$BIN"openapi-typescript` is the variable `BIN` and then the name; masking the value with
 * its quotes taken off read the variable `BINopenapi` and passed over the name. A single-quoted
 * part keeps its characters as they are.
 */
export function decisionValue(raw: string): string {
  const parts: string[] = [];
  let unquoted: string[] = [];
  for (let index = 0; index < raw.length; ) {
    const part = wordPart(raw, index);
    if (QUOTES.has(raw[index] as string)) {
      parts.push(maskedPart(unquoted.join("")));
      parts.push(raw[index] === DOUBLE_QUOTE ? maskedPart(part.value) : part.value);
      unquoted = [];
    } else {
      // An expansion part's value is its text as written; an escape's is the escaped character.
      unquoted.push(part.value);
    }
    index = part.end;
  }
  parts.push(maskedPart(unquoted.join("")));
  return parts.join("");
}
