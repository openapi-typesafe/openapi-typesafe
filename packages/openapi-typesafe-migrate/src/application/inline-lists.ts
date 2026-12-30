/**
 * A scan of the inline lists of a text that no parser of the project reads (JSON5, a broken
 * JSON or YAML file; TOML has its own reader, toml-reader.ts): `[` item `,` item … `]`, across
 * lines, nested lists each on its own, comments between items skipped (`#`, `//`, `/* … *\/`).
 * One pass, so a file costs its length (command-arrays.ts reads the items).
 */

/** One string item of a list, and the 1-based line it is on. */
export interface ListItem {
  readonly value: string;
  readonly line: number;
}

const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);
const BLANK_RE = /\s/;
const LIST_OPEN = "[";
const LIST_CLOSE = "]";
const SEPARATOR = ",";
const ESCAPE = "\\";
const NEWLINE = "\n";
const LINE_COMMENT = "#";
const SLASH = "/";
const STAR = "*";
/** The characters that end a plain scalar of a flow list. */
const PLAIN_END: ReadonlySet<string> = new Set([SEPARATOR, LIST_CLOSE, LIST_OPEN, NEWLINE]);

export class InlineLists {
  private at = 0;
  private line = 1;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** The first line that `lineOf` finds in a list of the text, in the order the lists open. */
  firstLine(lineOf: (items: readonly ListItem[]) => number | undefined): number | undefined {
    while (this.at < this.text.length) {
      const isOpen = this.text[this.at] === LIST_OPEN;
      this.step();
      const found = isOpen ? lineOf(this.items()) : undefined;
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  /** Moves one character on, counting lines. */
  private step(): void {
    this.line += this.text[this.at] === NEWLINE ? 1 : 0;
    this.at += 1;
  }

  private skipTo(end: string): void {
    while (this.at < this.text.length && !this.text.startsWith(end, this.at)) {
      this.step();
    }
  }

  /** Skips blanks and comments between items. */
  private skipBlanks(): void {
    for (;;) {
      const char = this.text[this.at] ?? "";
      const next = this.text[this.at + 1];
      if (BLANK_RE.test(char)) {
        this.step();
      } else if (char === LINE_COMMENT || (char === SLASH && next === SLASH)) {
        this.skipTo(NEWLINE);
      } else if (char === SLASH && next === STAR) {
        this.skipTo(`${STAR}${SLASH}`);
        this.step();
        this.step();
      } else {
        return;
      }
    }
  }

  /**
   * The string items of the list opened right before; none when it holds anything else. The
   * scan stops at a nested list, which the outer loop then reads as a list of its own.
   */
  private items(): ListItem[] {
    const items: ListItem[] = [];
    for (;;) {
      this.skipBlanks();
      const char = this.text[this.at] ?? "";
      if (char === LIST_CLOSE || char === LIST_OPEN) {
        return char === LIST_CLOSE ? items : [];
      }
      const line = this.line;
      const value = QUOTES.has(char) ? this.quoted(char) : this.plain();
      if (value === "") {
        return [];
      }
      items.push({ line, value });
      this.skipBlanks();
      if (this.text[this.at] !== SEPARATOR) {
        return this.text[this.at] === LIST_CLOSE ? items : [];
      }
      this.step();
    }
  }

  /** A YAML plain scalar of a flow list (`[npx, openapi-typescript]`), up to `,` `]` or `\n`. */
  private plain(): string {
    const start = this.at;
    while (this.at < this.text.length && !PLAIN_END.has(this.text[this.at] as string)) {
      this.step();
    }
    return this.text.slice(start, this.at).trim();
  }

  /** The string that opens at the current quote; the scan ends after its closing quote. */
  private quoted(quote: string): string {
    this.step();
    const start = this.at;
    while (this.at < this.text.length && this.text[this.at] !== quote) {
      this.at += this.text[this.at] === ESCAPE ? 1 : 0;
      this.step();
    }
    const value = this.text.slice(start, this.at);
    this.step();
    return value;
  }
}
