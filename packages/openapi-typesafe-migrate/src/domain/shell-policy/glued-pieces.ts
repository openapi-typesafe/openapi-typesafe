/**
 * The pieces of a word as written: plain text, and the expansions glued to it (`${F}t`, `-$F`,
 * `"${F}t"`, `-$1`, make `$(F)t`, `${{ env.F }}x`, `{{f}}t`). Quotes stay in the text pieces:
 * the readers of old flags read them as quoting (word-automata.ts). Single quotes and escapes
 * keep `$` as text.
 */

/** A piece of a word: text, or an expansion as written and where it is in the word. */
export type GluedPiece =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "expansion";
      readonly raw: string;
      readonly at: number;
      /** Whether the expansion is in double quotes, so the shell does not split it into fields. */
      readonly isQuoted: boolean;
    };

const DOLLAR = "$";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
const BACKSLASH = "\\";
const BACKQUOTE = "`";
const TEMPLATE_OPEN = "{{";
const TEMPLATE_CLOSE = "}}";
const CLOSING: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
const NAME_RE = /^[A-Za-z_]\w*/;
/** The special parameters and positional ones that `$` reads one character of. */
const SPECIAL_RE = /^[0-9@*#?$!-]/;

/** The end of a bracketed expansion that opens at `open`, nesting counted; -1 when unclosed. */
function bracketEnd(raw: string, open: number): number {
  const opening = raw[open] ?? "";
  const closing = CLOSING[opening] ?? "";
  let depth = 0;
  for (let at = open; at < raw.length; at++) {
    depth += raw[at] === opening ? 1 : raw[at] === closing ? -1 : 0;
    if (depth === 0) {
      return at + 1;
    }
  }
  return -1;
}

/** The end of the expansion that starts at `at` (a `$`, a backquote or `{{`), or -1 for none. */
function expansionEnd(raw: string, at: number): number {
  if (raw.startsWith(TEMPLATE_OPEN, at) || raw.startsWith(`${DOLLAR}${TEMPLATE_OPEN}`, at)) {
    const close = raw.indexOf(TEMPLATE_CLOSE, at);
    return close === -1 ? -1 : close + TEMPLATE_CLOSE.length;
  }
  if (raw[at] === BACKQUOTE) {
    const close = raw.indexOf(BACKQUOTE, at + 1);
    return close === -1 ? -1 : close + 1;
  }
  const next = raw[at + 1] ?? "";
  if (CLOSING[next] !== undefined) {
    return bracketEnd(raw, at + 1);
  }
  const rest = raw.slice(at + 1);
  const name = NAME_RE.exec(rest)?.[0] ?? SPECIAL_RE.exec(rest)?.[0];
  return name === undefined ? -1 : at + 1 + name.length;
}

/** Whether an expansion may start at `at`: a `$`, a backquote, or a template's `{{`. */
const opensExpansion = (raw: string, at: number): boolean =>
  raw[at] === DOLLAR || raw[at] === BACKQUOTE || raw.startsWith(TEMPLATE_OPEN, at);

/** The pieces of a word as written (above). */
export function gluedPieces(raw: string): GluedPiece[] {
  const pieces: GluedPiece[] = [];
  let text = "";
  let quote = "";
  for (let at = 0; at < raw.length; at++) {
    const char = raw[at] ?? "";
    const end = quote === SINGLE_QUOTE || !opensExpansion(raw, at) ? -1 : expansionEnd(raw, at);
    if (end !== -1) {
      pieces.push({ kind: "text", text }, {
        kind: "expansion",
        raw: raw.slice(at, end),
        at,
        isQuoted: quote === DOUBLE_QUOTE,
      } as const);
      text = "";
      at = end - 1;
      continue;
    }
    if (char === BACKSLASH && quote !== SINGLE_QUOTE) {
      text += raw[at + 1] ?? "";
      at += 1;
      continue;
    }
    if ((char === SINGLE_QUOTE || char === DOUBLE_QUOTE) && (quote === "" || quote === char)) {
      quote = quote === "" ? char : "";
    }
    text += char;
  }
  const last: GluedPiece = { kind: "text", text };
  return [...pieces, last].filter((piece) => piece.kind === "expansion" || piece.text !== "");
}
