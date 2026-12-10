import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * Commands written as lists of strings in data files (round 23): a `fly.toml` process
 * `["npx", "openapi-typescript", "a.yaml"]`, a pm2 `args` list, a JSON `cmd: [...]`, a YAML
 * block list. The items of one list are the words of one command when the old name is an item
 * after a launcher (`npx`, `pnpm dlx`, options between), or the first item with an argument of
 * the generator after it (an option, an API description, a URL). Each list is read by one scan
 * of the text, across lines, so a file costs its length.
 */

/** One string item of a list, and the 1-based line it is on. */
interface ListItem {
  readonly value: string;
  readonly line: number;
}

/** The launchers that run a package by its name, as list items. */
const LAUNCHERS: ReadonlySet<string> = new Set(["npx", "bunx", "pnpx", "dlx", "exec", "x"]);
const OPTION = "-";
const PATH_SEPARATOR = "/";
/** An argument the generator takes: an option, an API description file, a URL. */
const GENERATOR_ARGUMENT_RE = /^-|\.(?:ya?ml|json)$|^https?:\/\//;
const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);
const BLANK_RE = /\s/;
const LIST_OPEN = "[";
const LIST_CLOSE = "]";
const SEPARATOR = ",";
const ESCAPE = "\\";
const NEWLINE = "\n";
/** The characters that end a plain scalar of a flow list. */
const PLAIN_END: ReadonlySet<string> = new Set([SEPARATOR, LIST_CLOSE, LIST_OPEN, NEWLINE]);
/** A YAML block list item: `- npx` or `- "npx"`, with its indent and its text. */
const BLOCK_ITEM_RE = /^([ \t]*)-[ \t]+(\S.*)$/;

/** The base name of an item that names a program by its path. */
const baseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";

/** Whether the item at `index` starts the command of the old generator (above). */
function isCommandAt(items: readonly ListItem[], index: number): boolean {
  if (baseName(items[index]?.value ?? "") !== GENERATOR_COMMAND) {
    return false;
  }
  let before = index - 1;
  while (before >= 0 && items[before]?.value.startsWith(OPTION) === true) {
    before -= 1;
  }
  const launcher = items[before]?.value;
  if (launcher !== undefined && LAUNCHERS.has(baseName(launcher))) {
    return true;
  }
  return index === 0 && GENERATOR_ARGUMENT_RE.test(items[1]?.value ?? "");
}

/** The first line of a list whose items form a command of the old generator, or undefined. */
const commandLineOf = (items: readonly ListItem[]): number | undefined =>
  items.find((_, index) => isCommandAt(items, index))?.line;

/** A scan of the inline lists of a text: `[` string `,` string … `]`, across lines. */
class InlineLists {
  private at = 0;
  private line = 1;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** The first line of an inline list that holds a command of the old generator. */
  firstCommandLine(): number | undefined {
    for (; this.at < this.text.length; this.step()) {
      if (this.text[this.at] === LIST_OPEN) {
        this.step();
        const found = commandLineOf(this.items());
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  }

  /** Moves one character on, counting lines. */
  private step(): void {
    this.line += this.text[this.at] === NEWLINE ? 1 : 0;
    this.at += 1;
  }

  private skipBlanks(): void {
    while (this.at < this.text.length && BLANK_RE.test(this.text[this.at] as string)) {
      this.step();
    }
  }

  /** The string items of the list opened right before; none when it holds anything else. */
  private items(): ListItem[] {
    const items: ListItem[] = [];
    for (;;) {
      this.skipBlanks();
      const quote = this.text[this.at] ?? "";
      if (quote === LIST_CLOSE) {
        return items;
      }
      const line = this.line;
      const value = QUOTES.has(quote) ? this.quoted(quote) : this.plain();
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

/** A scalar without the quotes around it. */
function unquoted(value: string): string {
  const first = value[0] ?? "";
  const isQuoted = QUOTES.has(first) && value.length > 1 && value.endsWith(first);
  return isQuoted ? value.slice(1, -1) : value;
}

/** The first line of a YAML block list (`- npx` lines of one indent) that holds a command. */
function blockCommandLine(lines: readonly string[]): number | undefined {
  let items: ListItem[] = [];
  let indent: string | undefined;
  for (const [index, line] of [...lines, ""].entries()) {
    const item = BLOCK_ITEM_RE.exec(line);
    if (item === null || item[1] !== indent) {
      const found = commandLineOf(items);
      if (found !== undefined) {
        return found;
      }
      items = [];
    }
    indent = item?.[1];
    if (item !== null) {
      items.push({ value: unquoted((item[2] ?? "").trim()), line: index + 1 });
    }
  }
  return undefined;
}

/**
 * The first line of a text where a list of strings holds a command of the old generator, or
 * undefined (above).
 */
export function commandArrayLine(text: string): number | undefined {
  if (!text.includes(GENERATOR_COMMAND)) {
    return undefined;
  }
  const inline = new InlineLists(text).firstCommandLine();
  const block = blockCommandLine(text.split(NEWLINE));
  const found = [inline, block].filter((line): line is number => line !== undefined);
  return found.length === 0 ? undefined : Math.min(...found);
}
