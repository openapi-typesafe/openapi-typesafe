import { isTomlQuote, type TomlString, tomlStringAt } from "./toml-strings.js";

/**
 * The one reader of TOML: its keys, tables, strings and lists, each string decoded
 * (toml-strings.ts). It stops where the text is no TOML and gives what stood before.
 */

/** A string set to a key, or an item of a list set to it. */
export interface TomlEntry {
  /** The last keys of its path, the table's among them. */
  readonly keys: readonly string[];
  /** The table it stands in: a number of its own for each header and inline table. */
  readonly table: number;
  readonly isItem: boolean;
  readonly value: string;
  /** Where its opening quote is. */
  readonly start: number;
}

/** A string, or an item of a list: its decoded value (empty for no string), and its start. */
export interface TomlItem {
  readonly value: string;
  readonly start: number;
}

/** How many keys of a path tell a command: `tasks`, the task's name and the key in it. */
const KEPT_KEYS = 3;
/** The deepest nesting of lists and inline tables read, so a text of brackets ends the read. */
const MAX_DEPTH = 32;
const NEWLINE = "\n";
const COMMENT = "#";
const BYTE_ORDER_MARK = "\uFEFF";
const BLANK_RE = /[ \t]/;
export const BLANK_OR_BREAK_RE = /[ \t\r\n]/;
const BARE_KEY_RE = /[\w-]+/y;
const BARE_VALUE_RE = /[^\s,\]}#="'[{]+(?: \d[\w:.+-]*)?/y;

type Keys = readonly string[];
const withKeys = (path: Keys, more: Keys): Keys => [...path, ...more].slice(-KEPT_KEYS);

/** The text is no TOML from here on. */
class TomlSyntaxEnd extends Error {}

class TomlEntryReader {
  readonly entries: TomlEntry[] = [];
  /** Every string, keys and values, in order. */
  readonly strings: TomlItem[] = [];
  /** The items of each list, in the order the lists close. */
  readonly lists: TomlItem[][] = [];
  private readonly text: string;
  private at = 0;
  private table = 0;
  private tableCount = 0;

  constructor(text: string) {
    this.text = text;
    this.at = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  }

  /** Reads the whole text, or up to where it is no TOML. */
  read(): void {
    try {
      this.readTables();
    } catch (error) {
      if (!(error instanceof TomlSyntaxEnd)) {
        throw error;
      }
      // What stood before the bad syntax is read; the lines after it keep their names and steps.
    }
  }

  private readTables(): void {
    let path: Keys = [];
    for (this.skip(BLANK_OR_BREAK_RE); this.at < this.text.length; this.skip(BLANK_OR_BREAK_RE)) {
      if (this.text[this.at] === "[") {
        path = this.readHeader();
      } else {
        this.readPair(path, 0);
      }
    }
  }

  /** Skips blanks (and line breaks) and comments. */
  private skip(blank: RegExp): void {
    for (let one = this.text[this.at]; one !== undefined; one = this.text[this.at]) {
      if (one === COMMENT && blank === BLANK_OR_BREAK_RE) {
        const end = this.text.indexOf(NEWLINE, this.at);
        this.at = end < 0 ? this.text.length : end;
      } else if (blank.test(one)) {
        this.at += 1;
      } else {
        return;
      }
    }
  }

  private expect(sign: string): void {
    if (!this.text.startsWith(sign, this.at)) {
      throw new TomlSyntaxEnd();
    }
    this.at += sign.length;
  }

  /** `[a.b]` or `[[a.b]]`: the keys of the table that starts. */
  private readHeader(): Keys {
    const isList = this.text.startsWith("[[", this.at);
    this.expect(isList ? "[[" : "[");
    const keys = this.readKeys();
    this.expect(isList ? "]]" : "]");
    this.tableCount += 1;
    this.table = this.tableCount;
    return keys;
  }

  /** The last keys of a dotted key. */
  private readKeys(): Keys {
    let keys: Keys = [];
    for (;;) {
      this.skip(BLANK_RE);
      keys = withKeys(keys, [this.readKey()]);
      this.skip(BLANK_RE);
      if (this.text[this.at] !== ".") {
        return keys;
      }
      this.at += 1;
    }
  }

  private readKey(): string {
    if (isTomlQuote(this.text[this.at])) {
      return this.readString().value;
    }
    BARE_KEY_RE.lastIndex = this.at;
    const [key] = BARE_KEY_RE.exec(this.text) ?? [];
    if (key === undefined) {
      throw new TomlSyntaxEnd();
    }
    this.at += key.length;
    return key;
  }

  private readString(): TomlString {
    const found = tomlStringAt(this.text, this.at);
    if (found === undefined) {
      throw new TomlSyntaxEnd();
    }
    this.strings.push({ value: found.value, start: this.at });
    this.at = found.end;
    return found;
  }

  private readPair(path: Keys, depth: number): void {
    const keys = withKeys(path, this.readKeys());
    this.expect("=");
    this.skip(BLANK_RE);
    this.readValue(keys, depth, false);
  }

  /** Reads a value; gives its string, or an empty one for any other value. */
  private readValue(keys: Keys, depth: number, isItem: boolean): string {
    const { at, table, text } = this;
    if (depth > MAX_DEPTH) {
      throw new TomlSyntaxEnd();
    }
    if (isTomlQuote(text[at])) {
      const { value } = this.readString();
      this.entries.push({ keys, table, isItem, value, start: at });
      return value;
    }
    if (text[at] === "[") {
      const items: TomlItem[] = [];
      this.readItems("[", "]", () => {
        const start = this.at;
        items.push({ start, value: this.readValue(keys, depth + 1, true) });
      });
      this.lists.push(items);
    } else if (text[at] === "{") {
      this.tableCount += 1;
      this.table = this.tableCount;
      this.readItems("{", "}", () => this.readPair(keys, depth + 1));
      this.table = table;
    } else {
      this.readBare();
    }
    return "";
  }

  /** The items between two brackets, each read by `readItem`. */
  private readItems(open: string, close: string, readItem: () => void): void {
    this.expect(open);
    this.skip(BLANK_OR_BREAK_RE);
    while (this.text[this.at] !== close) {
      readItem();
      this.skip(BLANK_OR_BREAK_RE);
      if (this.text[this.at] !== close) {
        this.expect(",");
        this.skip(BLANK_OR_BREAK_RE);
      }
    }
    this.at += 1;
  }

  /** A number, a date or a boolean. */
  private readBare(): void {
    BARE_VALUE_RE.lastIndex = this.at;
    const [value] = BARE_VALUE_RE.exec(this.text) ?? [];
    if (value === undefined) {
      throw new TomlSyntaxEnd();
    }
    this.at += value.length;
  }
}

/** What a TOML text holds (above). */
export function readToml(text: string): Pick<TomlEntryReader, "entries" | "strings" | "lists"> {
  const reader = new TomlEntryReader(text);
  reader.read();
  return reader;
}
