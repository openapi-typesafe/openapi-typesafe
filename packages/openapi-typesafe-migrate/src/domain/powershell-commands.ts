import { anyWords, type HostCommand, type HostWord, PartList } from "./host-scripts.js";
import { mayNameGenerator } from "./package-names.js";
import { DROPPED_RE, POWERSHELL_LOOKUPS, TESTED_RE } from "./powershell-lookups.js";
import { programLookup } from "./program-lookups.js";

/**
 * The commands that a PowerShell script starts itself. One pass knows the comments, the strings
 * and the brackets, so a text in a string is never a command. A command starts at a line, after a
 * separator, in a bracket or as a value (`$x = npx …`). One whose words are not known for sure (an
 * array, a script block or `--%` among them) is not given; the commands inside its blocks are.
 */

/** The text is not read exactly from here on, so nothing of it is. */
class UnreadText extends Error {}

const SINGLE_QUOTES = "'\u2018\u2019\u201a\u201b";
const DOUBLE_QUOTES = '"\u201c\u201d\u201e';
const ESCAPE = "`";
const ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);
const CLOSERS: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["{", "}"],
]);
/** The deepest brackets that are read, so a text of brackets ends the read. */
const MAX_DEPTH = 100;

const SKIPPED_RE = /(?:[ \t\f\uFEFF\u00a0]+|`\r?\n|<#[\s\S]*?#>|#[^\n]*)+/y;
const HERE_STRING_RE = /@(["'])[ \t]*\r?\n(?:[\s\S]*?\n)??\1@/y;
const VARIABLE_RE = /\$(?:\w+(?::\w+)?|\{[^}]*\}|[?^$])/y;
/** What may follow a variable among the words of a command: its members and its items. */
const MEMBERS_RE = /(?:\.\w+|\[[^\]\r\n]*\])*/y;
const OPEN_NAME = "$" + "{";
const SPLAT_RE = /@\w+(?=[\s;|&(){},]|$)/y;
const REDIRECTION_RE = /[\d*]?>>?(?:&\d)?/y;
/** What opens a comment or a here string; one that is left was never closed. */
const OPENER_RE = /<#|@["'\u2018-\u201e]/y;
const VERBATIM_RE = /--%[^\r\n]*/y;
/** The words of the language, which start a statement that is no command. */
const LANGUAGE_WORDS: ReadonlySet<string> = new Set(
  (
    "begin break catch class continue do dynamicparam else elseif end enum exit filter finally " +
    "for foreach function if in param process return switch throw trap try until using while"
  ).split(" "),
);
/** The start of a command: its call sign, or a bare word. */
const COMMAND_RE = /&|\.(?=[ \t])|[\w~./\\][^\s;|&(){},<>]*/y;
const NUMBER_RE = /^\.?\d/;
const CALL_SIGN_RE = /&|\.(?=[ \t])/y;
const COMMAND_END_RE = /[\r\n;|&)}]/;
const WORD_END_RE = /[\s;|&(){},<>]/;
/** The commands of PowerShell itself and of its modules, which take a text as a text. */
const CMDLET_RE = /^(?:[A-Z]\w*|write)-\w+$/;

class PowerShellReader {
  readonly found: HostCommand[] = [];
  private readonly text: string;
  private at = 0;
  private depth = 0;
  /** Where the command starts that a condition tests. */
  private testedAt = -1;

  constructor(text: string) {
    this.text = text;
  }

  /** Reads statements up to the bracket that closes them, or to the end of the text. */
  read(closer?: string): void {
    this.depth += 1;
    let isStart = true;
    while (this.text[this.at] !== closer) {
      if (this.at >= this.text.length || this.depth > MAX_DEPTH) {
        throw new UnreadText();
      }
      isStart = this.readPiece(this.text[this.at] as string, isStart);
    }
    this.at += 1;
    this.depth -= 1;
  }

  /** The text that a pattern matches here. */
  private peek(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    return pattern.exec(this.text)?.[0];
  }

  /** The text that a pattern matches here, which is then read. */
  private take(pattern: RegExp): string | undefined {
    const found = this.peek(pattern);
    this.at += found?.length ?? 0;
    return found;
  }

  /** Reads a piece outside a command; gives whether a command may start after it. */
  private readPiece(one: string, isStart: boolean): boolean {
    if (this.take(SKIPPED_RE) !== undefined) {
      return isStart;
    }
    if (isStart && this.startsCommand()) {
      this.readCommand();
      return false;
    }
    if (this.readBracket(one) || this.take(HERE_STRING_RE) !== undefined || this.readHole()) {
      return false;
    }
    if (SINGLE_QUOTES.includes(one) || DOUBLE_QUOTES.includes(one)) {
      this.readString(new PartList());
      return false;
    }
    const condition = this.peek(TESTED_RE);
    this.testedAt = condition === undefined ? this.testedAt : this.at + condition.length;
    if (")}".includes(one) || this.take(OPENER_RE) !== undefined) {
      throw new UnreadText();
    }
    this.at += one === ESCAPE ? 2 : 1;
    return one === "\n" ? !this.isAfterComma() : ";=|&\r".includes(one);
  }

  /** Whether the line that ended here goes on in the next one, after a comma. */
  private isAfterComma(): boolean {
    let last = this.at - 2;
    while (" \t\r".includes(this.text[last] ?? "\n")) {
      last -= 1;
    }
    return this.text[last] === ",";
  }

  private startsCommand(): boolean {
    const word = this.peek(COMMAND_RE) ?? "";
    return word !== "" && !NUMBER_RE.test(word) && !LANGUAGE_WORDS.has(word.toLowerCase());
  }

  /** Reads a bracket with all it holds, if one opens here. */
  private readBracket(one: string): boolean {
    const closer = CLOSERS.get(one);
    if (closer !== undefined) {
      this.at += 1;
      this.read(closer);
    }
    return closer !== undefined;
  }

  private readCommand(): void {
    const words: HostWord[] = [];
    let isSure = true;
    const isTested = this.at === this.testedAt;
    this.take(CALL_SIGN_RE);
    for (;;) {
      this.take(SKIPPED_RE);
      if (this.at >= this.text.length || COMMAND_END_RE.test(this.text[this.at] as string)) {
        break;
      }
      const redirection = this.take(REDIRECTION_RE);
      if (redirection === undefined) {
        const word = this.readWord();
        isSure &&= word !== undefined;
        words.push(word ?? []);
      } else if (!redirection.includes("&")) {
        this.take(SKIPPED_RE);
        this.readWord();
      }
    }
    if (isSure) {
      this.addCommand(words, isTested || this.peek(DROPPED_RE) !== undefined);
    }
  }

  /** Adds a command; a lookup is one only where nothing but its success is used. */
  private addCommand(words: readonly HostWord[], isTest: boolean): void {
    const lookup = isTest ? programLookup(words, POWERSHELL_LOOKUPS) : undefined;
    const [[name] = []] = words;
    const isCmdlet = CMDLET_RE.test(name?.text ?? "") && !mayNameGenerator(name?.text ?? "");
    if (lookup !== undefined || !isCmdlet) {
      this.found.push(lookup ?? { form: "words", words });
    }
  }

  /** Reads a word of a command; undefined where it is not known to be one word. */
  private readWord(): HostWord | undefined {
    const start = this.at;
    const splat = this.take(SPLAT_RE);
    if (splat !== undefined) {
      return anyWords({ start, end: this.at });
    }
    if (this.take(VERBATIM_RE) ?? this.take(HERE_STRING_RE)) {
      return undefined;
    }
    if (this.take(OPENER_RE) !== undefined) {
      throw new UnreadText();
    }
    const one = this.text[start] as string;
    const parts = new PartList();
    if (one === "(" || SINGLE_QUOTES.includes(one) || DOUBLE_QUOTES.includes(one)) {
      this.readValue(one, parts);
      // What is glued to a string or a bracket is a word of its own, or none.
      return this.isWordEnd() ? parts.end() : undefined;
    }
    if (one === "@" && "({".includes(this.text[start + 1] ?? " ")) {
      this.at += 1;
    }
    if (this.isWordEnd()) {
      // A script block, a list or a sign that has no place among words.
      if (!this.readBracket(this.text[this.at] as string)) {
        this.at += 1;
      }
      return undefined;
    }
    while (!this.isWordEnd()) {
      this.readValue(this.text[this.at] as string, parts);
    }
    return parts.end();
  }

  private isWordEnd(): boolean {
    return this.at >= this.text.length || WORD_END_RE.test(this.text[this.at] as string);
  }

  /** Reads a character, a string, a variable or a bracket into the parts of a word. */
  private readValue(one: string, parts: PartList): void {
    const start = this.at;
    if (SINGLE_QUOTES.includes(one) || DOUBLE_QUOTES.includes(one)) {
      this.readString(parts);
    } else if (this.readBracket(one) || this.readHole()) {
      this.take(MEMBERS_RE);
      this.readBracket(this.text[this.at] === "(" ? "(" : "");
      parts.open({ start, end: this.at });
    } else {
      this.readCharacter(parts);
    }
  }

  /** Reads `$name` or `$( … )`. */
  private readHole(): boolean {
    if (this.text.startsWith("$(", this.at)) {
      this.at += 1;
      return this.readBracket("(");
    }
    const isVariable = this.take(VARIABLE_RE) !== undefined;
    if (!isVariable && this.text.startsWith(OPEN_NAME, this.at)) {
      throw new UnreadText();
    }
    return isVariable;
  }

  private readCharacter(parts: PartList): void {
    const start = this.at;
    const isEscape = this.text[start] === ESCAPE;
    const written = this.text[start + (isEscape ? 1 : 0)] ?? "";
    this.at += isEscape ? 2 : 1;
    parts.add(isEscape ? (ESCAPES.get(written) ?? written) : written, start, this.at);
  }

  /** Reads a string; a doubled quote is one, and only double quotes have holes and escapes. */
  private readString(parts: PartList): void {
    const quotes = SINGLE_QUOTES.includes(this.text[this.at] as string)
      ? SINGLE_QUOTES
      : DOUBLE_QUOTES;
    this.at += 1;
    parts.add("", this.at - 1, this.at);
    while (this.at < this.text.length) {
      const start = this.at;
      const one = this.text[start] as string;
      if (quotes.includes(one)) {
        this.at += 1;
        if (!quotes.includes(this.text[this.at] ?? " ")) {
          return;
        }
        this.at += 1;
        parts.add(one, start, this.at);
      } else if (quotes === SINGLE_QUOTES) {
        this.at += 1;
        parts.add(one, start, this.at);
      } else if (this.readHole()) {
        parts.open({ start, end: this.at });
      } else {
        this.readCharacter(parts);
      }
    }
    throw new UnreadText();
  }
}

/** The commands that a PowerShell script starts itself (above). */
export function powerShellCommands(text: string): HostCommand[] {
  const reader = new PowerShellReader(text);
  try {
    reader.read();
  } catch (error) {
    if (error instanceof UnreadText) {
      return [];
    }
    throw error;
  }
  return reader.found;
}
