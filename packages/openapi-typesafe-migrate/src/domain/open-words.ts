import { HOST_VALUE, HOST_WORDS, placedTogether, standIn } from "./host-words.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import { type PlacedCharacters, sliceCharacters } from "./source/embedded-script.js";

/**
 * How many words a value may be that a program puts into the line of a command, by its form: one
 * for a name of a file (`${spec} -o ${out}`), any number where the file shows that it holds
 * several. Then it may hold old flags, so the command keeps its name with a step.
 */

/** A value that the shell splits into words: one of the program, or a variable of the shell. */
const EXPANSION_RE = /\$\{\w+\}|\$\w+/g;
const QUOTES = "\"'";
/** A list of words: joined ones, those of a mise task, or the arguments of a script. */
const JOINED_RE = /\.join\s*\(|^\$args$|escapeShellArgs|concatStringsSep|\bvar\s*=\s*true/i;
/** A name that gets a list, more text, or a text with an option after a blank. */
const HELD_WORDS_RE = /\b(\w+)["']?[ \t]*(?:\+=|[:=][ \t]*(?:@\(|\[|["'`][^"'`\n]*[ \t]-))/g;
/** The same in a batch file, where the value needs no quotes. */
const SET_WORDS_RE = /^[ \t@]*set[ \t]+"?(\w+)=.*[ \t]-/gim;
/** An array of PowerShell with no brackets: `$words = 'a.yaml', '-it'`. */
const ARRAY_RE = /\$(\w+)[ \t]*=[ \t]*(?:"[^"\n]*"|'[^'\n]*')[ \t]*,[ \t]*["']/g;
/** One path that a program makes of its parts: `path.join(process.cwd(), "a.yaml")`. */
const PATH_RE =
  /^\W*(?:os\.|(path|posix|win32)\.)*(?:resolve|join(?!\(\W*\)))\((?:[^()]|\([^()]*\))*\)\W*$/;
const JOIN_IMPORT_RE =
  /\bjoin\b[^{}()]{0,80}\}\s*(?:from|=\s*require\()\s*["'](?:node:)?path\b|\bos\.path import\b/;
const NAME_RE = /^\W*(\w+)\W*$/;
/** How far the name of the generator may stand before the one word after it. */
const NAME_REACH = GENERATOR_COMMAND.length + 20;
const BLANKS_RE = /\s+/;
const COMMAND_END_RE = /[ \t]*(?:$|[\n;&|<>)])/y;

/** An expansion in the text of a command. */
interface Expansion {
  readonly start: number;
  readonly end: number;
}

export class OpenWords {
  readonly source: string;
  private names: ReadonlySet<string> | undefined;

  constructor(source: string) {
    this.source = source;
  }

  /** The text of a command, where each value that may be any number of words says so. */
  counted(placed: PlacedCharacters): PlacedCharacters {
    const parts: PlacedCharacters[] = [];
    let from = 0;
    for (const { index, 0: raw } of placed.text.matchAll(EXPANSION_RE)) {
      const end = index + raw.length;
      const isBare = ![placed.text[index - 1], placed.text[end]].some((one) =>
        QUOTES.includes(one ?? " "),
      );
      if (isBare && this.isMany(placed, { start: index, end })) {
        const written = { start: placed.offsets[index] ?? 0, end: placed.ends[end - 1] ?? 0 };
        parts.push(sliceCharacters(placed, from, index), standIn(HOST_WORDS, written));
        from = end;
      }
    }
    return from === 0 ? placed : placedTogether([...parts, sliceCharacters(placed, from)]);
  }

  private isMany(placed: PlacedCharacters, { start, end }: Expansion): boolean {
    const { text, offsets, ends } = placed;
    const isValue = text.slice(start, end) === HOST_VALUE;
    const written = this.source.slice(offsets[start], ends[end - 1]);
    const path = PATH_RE.exec(written);
    if (path !== null && (path[1] !== undefined || JOIN_IMPORT_RE.test(this.source))) {
      return false;
    }
    const name = NAME_RE.exec(written)?.[1] ?? "";
    COMMAND_END_RE.lastIndex = end;
    const isLast = COMMAND_END_RE.test(text);
    // The one word after the generator may be the whole rest of its command.
    const [last, blank] = text
      .slice(Math.max(0, start - NAME_REACH), start)
      .split(BLANKS_RE)
      .slice(-2);
    const isAlone = blank === "" && last?.includes(GENERATOR_COMMAND) === true;
    const isAppended = isValue && end === text.length && this.isJoined(offsets[start] ?? 0);
    return (isLast && (isAlone || isAppended)) || JOINED_RE.test(written) || this.holds(name);
  }

  /** Whether the value at an offset is joined to the text before it (`"npx … " + flags`). */
  private isJoined(offset: number): boolean {
    let at = offset - 1;
    while (" \t\r\n".includes(this.source[at] ?? "+")) {
      at -= 1;
    }
    return this.source[at] === "+";
  }

  private holds(name: string): boolean {
    this.names ??= new Set(
      [HELD_WORDS_RE, ARRAY_RE, SET_WORDS_RE].flatMap((words) =>
        [...this.source.matchAll(words)].map(([, held = ""]) => held),
      ),
    );
    return this.names.has(name);
  }
}
