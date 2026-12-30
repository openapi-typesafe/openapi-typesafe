import {
  type CodeLiteral,
  codeLiteralAt,
  literalPrefix,
  NO_PREFIX,
  quoteAt,
} from "./host-code-literals.js";
import { type HostPart, openPart } from "./host-scripts.js";

/**
 * The tokens of a Python file: names, strings, signs and the breaks between statements. A text
 * with a quote or a bracket that nothing closes, or a stray backslash, is not read exactly, so it
 * gives no tokens at all and nothing in it is edited.
 */
export interface PythonToken {
  readonly kind: "name" | "string" | "sign" | "break";
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** How many brackets are open around it; a bracket stands outside its own pair. */
  readonly depth: number;
  /** The parts of a string: its characters, and what the program fills. */
  readonly parts: readonly HostPart[];
}

/** The text of tokens without the blanks between them. */
export const textOf = (tokens: readonly PythonToken[]): string =>
  tokens.map(({ text }) => text).join("");

const PIECE_RE = /[ \t\r\f\uFEFF]+|\\\r?\n|#[^\n]*|[\p{L}\p{N}_]+|\*\*|:=|->|[=!<>+]=|[\s\S]/uy;
const SKIPPED_RE = /^(?:[ \t\r\f\uFEFF#]|\\\r?\n)/;
const NAME_RE = /^[\p{L}\p{N}_]/u;
const NEWLINE = "\n";
const STATEMENT_ENDS: readonly string[] = [NEWLINE, ";"];
/** Signs that no Python file has outside its strings. */
const FOREIGN_SIGNS: readonly string[] = ["\\", "`"];
const OPENERS = "([{";
const CLOSERS = ")]}";

/** The parts of a literal with the end of each character: every one is written as itself. */
const placedParts = ({ parts, end }: CodeLiteral, quote: string): HostPart[] =>
  parts.map((part, index) => {
    const start = part.offsets[0] ?? end;
    const next = parts[index + 1]?.offsets[0] ?? end - quote.length;
    return part.isOpen
      ? openPart({ start, end: next })
      : { ...part, ends: part.offsets.map((offset) => offset + 1) };
  });

class PythonTokenReader {
  readonly tokens: PythonToken[] = [];
  /** The closing brackets that the open ones wait for. */
  private readonly open: string[] = [];
  private readonly text: string;
  private at = 0;

  constructor(text: string) {
    this.text = text;
  }

  /** Reads the file; false where it is not read exactly. */
  read(): boolean {
    while (this.at < this.text.length) {
      const quote = quoteAt(this.text, this.at);
      if (!(quote === undefined ? this.readPiece() : this.readString(quote))) {
        return false;
      }
    }
    return this.open.length === 0;
  }

  private add(kind: PythonToken["kind"], start: number, end: number, parts: HostPart[] = []): void {
    const text = this.text.slice(start, end);
    this.tokens.push({ kind, text, start, end, depth: this.open.length, parts });
    this.at = end;
  }

  private readString(quote: string): boolean {
    const { at, tokens } = this;
    const glued = tokens.at(-1);
    const prefix =
      glued?.kind === "name" && glued.end === at ? literalPrefix(glued.text) : undefined;
    const literal = codeLiteralAt(this.text, at, quote, {
      ...(prefix ?? NO_PREFIX),
      keepsQuotes: true,
    });
    if (literal === undefined || FOREIGN_SIGNS.includes(quote)) {
      return false;
    }
    const start = prefix === undefined ? at : (tokens.pop()?.start ?? at);
    this.add("string", start, literal.end, placedParts(literal, quote));
    return true;
  }

  private readPiece(): boolean {
    const { at } = this;
    PIECE_RE.lastIndex = at;
    const [piece = ""] = PIECE_RE.exec(this.text) ?? [];
    const end = at + piece.length;
    if (SKIPPED_RE.test(piece) || (piece === NEWLINE && this.open.length > 0)) {
      this.at = end;
    } else if (STATEMENT_ENDS.includes(piece)) {
      this.add("break", at, end);
    } else if (NAME_RE.test(piece)) {
      this.add("name", at, end);
    } else {
      return this.readSign(piece, end);
    }
    return true;
  }

  private readSign(sign: string, end: number): boolean {
    const isClosed = !CLOSERS.includes(sign) || this.open.pop() === sign;
    this.add("sign", this.at, end);
    if (OPENERS.includes(sign)) {
      this.open.push(CLOSERS[OPENERS.indexOf(sign)] as string);
    }
    return isClosed && !FOREIGN_SIGNS.includes(sign);
  }
}

/** The tokens of a Python file (above); none for a text that is not read exactly. */
export function pythonTokens(text: string): readonly PythonToken[] {
  const reader = new PythonTokenReader(text);
  return reader.read() ? reader.tokens : [];
}
