import { NEWER_IDENTIFIER_PART } from "./newer-identifier-part.js";
import { NEWER_IDENTIFIER_START } from "./newer-identifier-start.js";

/**
 * Identifier rules of ECMAScript (Unicode `ID_Start` / `ID_Continue`, plus `$`, `_`, ZWNJ and
 * ZWJ), for names built from document text, without the characters that the scanner of the lowest
 * supported TypeScript (5.4) does not know. Node.js follows a newer Unicode version than
 * TypeScript's identifier tables, so a name such as `꟒Name` (Unicode 17) passed here and failed to
 * parse with "Invalid character" (ADR-019); TypeScript 5.4 also rejects ZWJ and characters that
 * TypeScript 6 accepts. Removing these also gives the same names on every supported Node.js
 * version.
 */

const IDENTIFIER_START_RE = new RegExp(
  `^[[\\p{ID_Start}$_]--[${NEWER_IDENTIFIER_START.join("")}]]`,
  "v",
);
const INVALID_IDENTIFIER_PART_RE = new RegExp(
  `[^[\\p{ID_Continue}$\\u{200C}\\u{200D}]--[${NEWER_IDENTIFIER_PART.join("")}]]`,
  "gv",
);

/** Whether the text starts with a character that may start an identifier. */
export function hasIdentifierStart(text: string): boolean {
  return IDENTIFIER_START_RE.test(text);
}

/** The text with each character that cannot be part of an identifier replaced by `_`. */
export function withIdentifierParts(text: string): string {
  return text.replace(INVALID_IDENTIFIER_PART_RE, "_");
}

/** Whether the text is an identifier as it is. */
export function isIdentifierText(text: string): boolean {
  return hasIdentifierStart(text) && withIdentifierParts(text) === text;
}

/**
 * The names TypeScript does not accept as a type alias name: reserved words, strict mode and
 * module reserved words, and predefined type names (`void`, `string`, …). Checked with the
 * TypeScript 6.0 compiler on `export type <name> = 1;` in a module.
 */
const RESERVED_TYPE_NAMES: ReadonlySet<string> = new Set(
  (
    "any as await bigint boolean break case catch class const continue debugger default delete " +
    "do else enum export extends false finally for function if implements import in instanceof " +
    "interface let never new null number object package private protected public return static " +
    "string super switch symbol this throw true try typeof undefined unknown var void while with " +
    "yield"
  ).split(" "),
);

/** Whether TypeScript rejects the text as the name of a type alias. */
export function isReservedTypeName(text: string): boolean {
  return RESERVED_TYPE_NAMES.has(text);
}
