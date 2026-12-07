/**
 * Bash's ANSI-C quoting (`$'…'`): the escapes it decodes inside the quotes, so a name written
 * with them (`$'openapi-\x74ypescript'`) is read as the program bash runs. An escape bash does
 * not know keeps its backslash, as bash keeps it. A NUL ends the text of the quotes: bash keeps
 * C strings, so `$'openapi-typescript\0junk'` is `openapi-typescript`, and the word goes on
 * after the closing quote.
 */

const NUL = "\u0000";

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  a: "\u0007",
  b: "\b",
  e: "\u001b",
  E: "\u001b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
};

/** The numeric escapes: their letter, their digits and how many of them at most. */
const NUMERIC_ESCAPES: Readonly<
  Record<string, { readonly digits: RegExp; readonly most: number }>
> = {
  x: { digits: /[0-9a-fA-F]/, most: 2 },
  u: { digits: /[0-9a-fA-F]/, most: 4 },
  U: { digits: /[0-9a-fA-F]/, most: 8 },
};
const OCTAL_DIGIT = /[0-7]/;
const OCTAL_MOST = 3;
const HEX = 16;
const OCTAL = 8;
const CONTROL_MASK = 0x1f;
const MAX_CODE_POINT = 0x10ffff;

/** The digits of `pattern` at `from`, at most `most` of them. */
function digitsAt(body: string, from: number, pattern: RegExp, most: number): string {
  let end = from;
  while (end < body.length && end - from < most && pattern.test(body[end] as string)) {
    end += 1;
  }
  return body.slice(from, end);
}

/** One escape at `at` (its backslash): what bash writes for it and where the next text starts. */
function escapeAt(body: string, at: number): { readonly text: string; readonly next: number } {
  const letter = body[at + 1] ?? "";
  const simple = SIMPLE_ESCAPES[letter];
  if (simple !== undefined) {
    return { text: simple, next: at + 2 };
  }
  const numeric = NUMERIC_ESCAPES[letter];
  if (numeric !== undefined) {
    const digits = digitsAt(body, at + 2, numeric.digits, numeric.most);
    const next = at + 2 + digits.length;
    const code = Number.parseInt(digits, HEX);
    // No digits, or past the last code point: no character, so the text stays as written.
    const isCharacter = digits !== "" && code <= MAX_CODE_POINT;
    return { text: isCharacter ? String.fromCodePoint(code) : body.slice(at, next), next };
  }
  const octal = digitsAt(body, at + 1, OCTAL_DIGIT, OCTAL_MOST);
  if (octal !== "") {
    return {
      text: String.fromCharCode(Number.parseInt(octal, OCTAL)),
      next: at + 1 + octal.length,
    };
  }
  if (letter === "c" && at + 2 < body.length) {
    const code = (body.codePointAt(at + 2) ?? 0) & CONTROL_MASK;
    return { text: String.fromCharCode(code), next: at + 3 };
  }
  return { text: `\\${letter}`, next: at + 1 + letter.length };
}

/**
 * A piece of the body of `$'…'` as bash reads it: Source text that stays as written, or the
 * text that one escape writes, at the escape's place and width in the Source.
 */
export type AnsiCPiece =
  | { readonly kind: "copy"; readonly start: number; readonly end: number }
  | { readonly kind: "write"; readonly text: string; readonly at: number; readonly width: number };

/**
 * The body of `$'…'` in `source` from `start` to `end` as pieces, up to a NUL, which ends
 * the text. An escape bash does not know stays as written.
 */
export function ansiCPieces(source: string, start: number, end: number): AnsiCPiece[] {
  const body = source.slice(start, end);
  const pieces: AnsiCPiece[] = [];
  let copied = 0;
  for (let at = body.indexOf("\\"); at !== -1; ) {
    const { text, next } = escapeAt(body, at);
    if (text === NUL) {
      pieces.push({ kind: "copy", start: start + copied, end: start + at });
      return pieces;
    }
    if (text !== body.slice(at, next)) {
      pieces.push({ kind: "copy", start: start + copied, end: start + at });
      pieces.push({ kind: "write", text, at: start + at, width: next - at });
      copied = next;
    }
    at = body.indexOf("\\", next);
  }
  pieces.push({ kind: "copy", start: start + copied, end });
  return pieces;
}

/** The text bash makes of the body of `$'…'`. */
export function decodeAnsiC(body: string): string {
  let decoded = "";
  let copied = 0;
  for (let at = body.indexOf("\\"); at !== -1; at = body.indexOf("\\", copied)) {
    const decodedEscape = escapeAt(body, at);
    if (decodedEscape.text === NUL) {
      return decoded + body.slice(copied, at);
    }
    decoded += body.slice(copied, at) + decodedEscape.text;
    copied = decodedEscape.next;
  }
  return decoded + body.slice(copied);
}
