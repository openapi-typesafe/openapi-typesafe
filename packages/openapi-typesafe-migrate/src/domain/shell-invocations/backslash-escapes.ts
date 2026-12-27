/**
 * The backslash escapes that bash's `printf` decodes in its format, and that `echo -e` (and
 * printf's `%b`) decodes in its text, as GNU bash 5.3 decodes them (checked with BASH5). A name
 * written with them (`printf 'npx openapi-\x74ypescript\n' | sh`) is the text the second shell
 * reads. An escape that bash does not know keeps its backslash, as bash keeps it.
 */

/** Where the escapes are: a printf format, or the text of `echo -e` and printf's `%b`. */
export type EscapeDialect = "printf-format" | "echo";

/** One escape: what bash writes for it, where the next text starts, and whether it ends all. */
export interface DecodedEscape {
  readonly text: string;
  readonly next: number;
  /** `\c` in echo text: bash writes nothing more. */
  readonly isStop: boolean;
}

const LETTER_ESCAPES: Readonly<Record<string, string>> = {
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
};
/** The escapes that only a printf format decodes: echo keeps their backslash. */
const FORMAT_ONLY_ESCAPES: Readonly<Record<string, string>> = { '"': '"', "?": "?", "'": "'" };
const NUMERIC_ESCAPES: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 };
const HEX_DIGIT_RE = /[0-9a-fA-F]/;
const OCTAL_DIGIT_RE = /[0-7]/;
/** How many octal digits an octal escape has at most, in both dialects. */
const OCTAL_MOST = 3;
/** Echo's octal escape starts with a `0`: `\0NNN`; a printf format's does not: `\NNN`. */
const ECHO_OCTAL_LEAD = "0";
const STOP = "c";
const HEX = 16;
const OCTAL = 8;
const MAX_CODE_POINT = 0x10ffff;

/** The digits of `pattern` at `from`, at most `most` of them. */
function digitsAt(text: string, from: number, pattern: RegExp, most: number): string {
  let end = from;
  while (end < text.length && end - from < most && pattern.test(text[end] as string)) {
    end += 1;
  }
  return text.slice(from, end);
}

const kept = (text: string, at: number, next: number): DecodedEscape => ({
  text: text.slice(at, next),
  next,
  isStop: false,
});

/** The octal escape at `at`, or undefined when there is none in the dialect. */
function octalAt(text: string, at: number, dialect: EscapeDialect): DecodedEscape | undefined {
  const lead = dialect === "echo" ? ECHO_OCTAL_LEAD : "";
  if (dialect === "echo" && text[at + 1] !== ECHO_OCTAL_LEAD) {
    return undefined;
  }
  const from = at + 1 + lead.length;
  const digits = digitsAt(text, from, OCTAL_DIGIT_RE, OCTAL_MOST);
  if (digits === "" && lead === "") {
    return undefined;
  }
  const code = digits === "" ? 0 : Number.parseInt(digits, OCTAL);
  return { text: String.fromCharCode(code), next: from + digits.length, isStop: false };
}

/** The escape whose backslash is at `at` of `text`. */
export function escapeAt(text: string, at: number, dialect: EscapeDialect): DecodedEscape {
  const letter = text[at + 1] ?? "";
  const simple =
    LETTER_ESCAPES[letter] ??
    (dialect === "printf-format" ? FORMAT_ONLY_ESCAPES[letter] : undefined);
  if (simple !== undefined) {
    return { text: simple, next: at + 2, isStop: false };
  }
  const most = NUMERIC_ESCAPES[letter];
  if (most !== undefined) {
    const digits = digitsAt(text, at + 2, HEX_DIGIT_RE, most);
    const next = at + 2 + digits.length;
    const code = Number.parseInt(digits, HEX);
    const isCharacter = digits !== "" && code <= MAX_CODE_POINT;
    return isCharacter
      ? { text: String.fromCodePoint(code), next, isStop: false }
      : kept(text, at, next);
  }
  const octal = octalAt(text, at, dialect);
  if (octal !== undefined) {
    return octal;
  }
  if (letter === STOP && dialect === "echo") {
    return { text: "", next: text.length, isStop: true };
  }
  return kept(text, at, at + 1 + letter.length);
}
