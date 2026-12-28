import { appendAll } from "./list-append.js";
import { isTomlQuote, tomlStringAt } from "./toml-strings.js";

/**
 * The arrays of a TOML text and their items (round 25, in place of a regex scan): one pass
 * that reads strings (toml-strings.ts), comments, table headers (`[a]`, `[[a]]`, which only
 * start a line outside a value), inline tables and nested arrays as TOML does. Each array gives
 * its items in order: a string as its decoded value, any other value (a number, a table, an
 * array) as an empty one. A text TOML rejects (a string that does not end) is read up to there.
 */

/** One item of an array: its decoded value (empty for no string), and where it starts. */
export interface TomlItem {
  readonly value: string;
  readonly start: number;
}

const ARRAY_OPEN = "[";
const ARRAY_CLOSE = "]";
const TABLE_OPEN = "{";
const TABLE_CLOSE = "}";
const COMMENT = "#";
const NEWLINE = "\n";
const SEPARATOR = ",";
/** The characters that end a bare value (a number, a date, a boolean) or a bare key. */
const BARE_END_RE = /[\s,\]}#=[{"']/;
const BLANK_RE = /[ \t\r]/;

/** A container being read: an array with its items, or an inline table. */
type Container =
  { readonly kind: "array"; readonly items: TomlItem[] } | { readonly kind: "table" };

class TomlListReader {
  private at = 0;
  /** Whether only blanks came since the last line break at the top: a header may start. */
  private isLineStart = true;
  private readonly stack: Container[] = [];
  readonly arrays: TomlItem[][] = [];
  /** Every string of the text, keys and values, in order. */
  readonly strings: TomlItem[] = [];
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** Reads the whole text; stops at a string TOML rejects. */
  read(): void {
    while (this.at < this.text.length) {
      if (!this.readOne()) {
        return;
      }
    }
  }

  /** Reads the token at the current place; false where the text stops being TOML. */
  private readOne(): boolean {
    const character = this.text[this.at] ?? "";
    if (character === COMMENT) {
      this.skipComment();
    } else if (character === NEWLINE || BLANK_RE.test(character)) {
      this.isLineStart = character === NEWLINE ? this.stack.length === 0 : this.isLineStart;
      this.at += 1;
    } else if (isTomlQuote(character)) {
      return this.readString();
    } else {
      this.readStructure(character);
    }
    return true;
  }

  private skipComment(): void {
    const end = this.text.indexOf(NEWLINE, this.at);
    this.at = end === -1 ? this.text.length : end;
  }

  /** Reads a string: an item of the array it is in, or a key or a value outside any. */
  private readString(): boolean {
    const found = tomlStringAt(this.text, this.at);
    if (found === undefined) {
      return false;
    }
    this.addItem({ value: found.value, start: this.at });
    this.strings.push({ value: found.value, start: this.at });
    this.at = found.end;
    return true;
  }

  /** Adds an item to the array being read, if the place is one. */
  private addItem(item: TomlItem): void {
    const top = this.stack.at(-1);
    if (top?.kind === "array") {
      top.items.push(item);
    }
    this.isLineStart = false;
  }

  /** Reads a bracket, a brace, a separator, `=` or a bare value. */
  private readStructure(character: string): void {
    if (character === ARRAY_OPEN && this.isLineStart) {
      this.skipHeader();
    } else if (character === ARRAY_OPEN || character === TABLE_OPEN) {
      this.addItem({ value: "", start: this.at });
      const items: TomlItem[] = [];
      this.stack.push(character === ARRAY_OPEN ? { kind: "array", items } : { kind: "table" });
      this.at += 1;
    } else if (character === ARRAY_CLOSE || character === TABLE_CLOSE) {
      const closed = this.stack.pop();
      appendAll(this.arrays, closed?.kind === "array" ? [closed.items] : []);
      this.at += 1;
    } else if (character === SEPARATOR || BARE_END_RE.test(character)) {
      this.isLineStart = false;
      this.at += 1;
    } else {
      this.readBare();
    }
  }

  /** Reads a bare value or key: an empty item where an array holds it. */
  private readBare(): void {
    const start = this.at;
    while (this.at < this.text.length && !BARE_END_RE.test(this.text[this.at] ?? "")) {
      this.at += 1;
    }
    this.addItem({ value: "", start });
  }

  /** Skips a table header (`[a."b]"]`, `[[a]]`): its quoted keys may hold brackets. */
  private skipHeader(): void {
    this.isLineStart = false;
    this.at += 1;
    while (this.at < this.text.length && this.text[this.at] !== NEWLINE) {
      const character = this.text[this.at];
      if (isTomlQuote(character)) {
        this.at = tomlStringAt(this.text, this.at)?.end ?? this.text.length;
      } else {
        this.at += 1;
        if (character === ARRAY_CLOSE && this.text[this.at] !== ARRAY_CLOSE) {
          return;
        }
      }
    }
  }
}

/** The arrays of a TOML text, each with its items (above), in the order they close. */
export function tomlArrays(text: string): TomlItem[][] {
  const reader = new TomlListReader(text);
  reader.read();
  return reader.arrays;
}

/** Every string of a TOML text, decoded, with where it starts. */
export function tomlStrings(text: string): TomlItem[] {
  const reader = new TomlListReader(text);
  reader.read();
  return reader.strings;
}
