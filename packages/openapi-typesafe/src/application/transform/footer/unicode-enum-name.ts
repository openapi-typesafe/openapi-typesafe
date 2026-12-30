import { hasIdentifierStart, withIdentifierParts } from "../../../domain/ir/identifier-text.js";

/**
 * Enum names of names without a Latin letter, a digit, `_` or `$` (`注文/状態`), which the
 * original could not build. A TypeScript identifier may have letters of any script, so the name
 * keeps them (ADR-019).
 */

/** What `withIdentifierParts` writes for a character that no identifier may have. */
const REPLACED_CHARACTER = "_";
const LEADING_SEPARATORS_RE = /^\/+(?=.)/su;
const CODE_POINT_PREFIX = "U";
const HEXADECIMAL = 16;

/** The word with its first character changed, unless no identifier may have the result. */
function withFirstCharacter(word: string, change: (character: string) => string): string {
  const [first = ""] = word;
  const changed = change(first);
  const isKept = withIdentifierParts(changed) === changed;
  return isKept ? `${changed}${word.slice(first.length)}` : word;
}

/**
 * `статус` → `Статус`. A few letters stay (`ɤ`): their upper case is newer than TypeScript's
 * tables (ADR-019).
 */
export function capitalized(word: string): string {
  return withFirstCharacter(word, (character) => character.toUpperCase());
}

/** `Статус` → `статус`. */
export function uncapitalized(word: string): string {
  return withFirstCharacter(word, (character) => character.toLowerCase());
}

/** `🐱` → `U1F431`: the code points of a name without any character of an identifier. */
function codePointName(name: string): string {
  const characters = [...name.replace(LEADING_SEPARATORS_RE, "")];
  return characters
    .map((character) => character.codePointAt(0)?.toString(HEXADECIMAL).toUpperCase())
    .map((codePoint) => `${CODE_POINT_PREFIX}${codePoint}`)
    .join(REPLACED_CHARACTER);
}

/**
 * The enum name of a name that is not empty and has no ASCII identifier character: its words,
 * each capitalized (`статус заказа` → `СтатусЗаказа`), or its code points when it has none.
 * `prefix` goes before a character that may be in an identifier but not start it (`１`).
 */
export function unicodeEnumName(name: string, prefix: string): string {
  const words = withIdentifierParts(name).split(REPLACED_CHARACTER);
  const joined = words.map(capitalized).join("");
  if (joined === "") {
    return codePointName(name);
  }
  return hasIdentifierStart(joined) ? joined : `${prefix}${joined}`;
}
