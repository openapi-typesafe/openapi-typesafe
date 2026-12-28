/**
 * The string literals of a line in a host language the tool does not know (JavaScript, Python,
 * Groovy, JSON, Ruby, YAML), decoded before a shell reads their text
 * (docs/architecture/migrate-call-graph.md, "Unmodelled text fails closed"). In
 * `execSync("bash gen.sh \"-it\"")` the shell gets `bash gen.sh "-it"`, so `-it` is a flag; the
 * raw text would hide it. Only the escapes with one meaning in every such language are decoded:
 * `\"`, `\'` and `\\`. Any other escape (`\n`, `\x2d`, `\u002d`, `\$`) and an interpolation
 * (`#{f}`) means another thing in each language, so the literal is open: its words are not all
 * known. Stages 2 to 4 read their strings through this one decoder.
 */

/** A string literal of one line, as the host language holds it. */
export interface HostLiteral {
  /** The text the host gives the shell, with the exact escapes decoded. */
  readonly text: string;
  /** The offset in the line of each character of `text`, and of its end. */
  readonly offsets: readonly number[];
  /** The offset of the opening quote. */
  readonly start: number;
  /** The offset after the closing quote, or the line's end where it is not closed. */
  readonly end: number;
  readonly isClosed: boolean;
  /** Whether an escape or an interpolation has no one meaning: its words are not all known. */
  readonly isOpen: boolean;
}

const QUOTES = "\"'";
const BACKSLASH = "\\";
/** The escapes every host language decodes to the escaped character. */
const EXACT_ESCAPES = "\"'\\";
/** A Ruby, CoffeeScript or Crystal interpolation, which the shell would read as a comment. */
const INTERPOLATION = "#{";
const TRIPLE = 3;

/** The literal's text and its state, decoded from `from` up to its closing `quote`. */
interface Decoded {
  text: string;
  offsets: number[];
  isOpen: boolean;
}

/** Decodes one escape at `at` (a backslash) into `decoded`; returns the offset after it. */
function decodeEscape(line: string, at: number, decoded: Decoded): number {
  const escaped = line[at + 1];
  if (escaped === undefined) {
    decoded.isOpen = true;
    return at + 1;
  }
  if (!EXACT_ESCAPES.includes(escaped)) {
    // Another escape means another thing in each host: the literal is open. Its character is
    // kept so the shell still finds the runs in it.
    decoded.isOpen = true;
  }
  decoded.text += escaped;
  decoded.offsets.push(at + 1);
  return at + 2;
}

/** The literal opened by `quote` at `start` (its delimiter one or three quotes long). */
function literalAt(line: string, start: number, quote: string): HostLiteral {
  const decoded: Decoded = { text: "", offsets: [], isOpen: false };
  let at = start + quote.length;
  while (at < line.length && !line.startsWith(quote, at)) {
    if (line[at] === BACKSLASH) {
      at = decodeEscape(line, at, decoded);
      continue;
    }
    if (line.startsWith(INTERPOLATION, at)) {
      decoded.isOpen = true;
    }
    decoded.text += line[at] as string;
    decoded.offsets.push(at);
    at += 1;
  }
  const isClosed = at < line.length;
  decoded.offsets.push(at);
  const end = isClosed ? at + quote.length : line.length;
  return { ...decoded, start, end, isClosed };
}

/**
 * The string literals of a line, from left to right: each opens at a quote outside the ones
 * before it and closes at the same quote not escaped. A tripled quote (`'''`, `"""` of Python
 * and Groovy) closes at the same three.
 */
export function hostLiterals(line: string): HostLiteral[] {
  const literals: HostLiteral[] = [];
  let at = 0;
  while (at < line.length) {
    const character = line[at] as string;
    if (character === BACKSLASH) {
      at += 2;
      continue;
    }
    if (!QUOTES.includes(character)) {
      at += 1;
      continue;
    }
    const tripled = character.repeat(TRIPLE);
    const literal = literalAt(line, at, line.startsWith(tripled, at) ? tripled : character);
    literals.push(literal);
    at = literal.end;
  }
  return literals;
}
