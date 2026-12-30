import { type HostCommand, type HostWord, PartList } from "./host-words.js";
import { programLookup } from "./program-lookups.js";

/**
 * The commands of a Windows batch file: the words of each command that `&`, `&&`, `||` or `|`
 * parts on a line. `%X%` and `!X!` are values, `%*` is any number of words. A command of the
 * language itself (`if`, `set`, `echo`) is not read, nor is a line with a bracket or a lone `%`
 * outside quotes, or with an open quote.
 */

/** A line, with the ones that `^` joins to it. */
const LINE_RE = /[^\r\n]+(?:(?<=\^)\r?\n[^\r\n]*)*/g;
/** A remark or a label, which takes the rest of the line, separators too. */
const REMARK_RE = /(?:rem\b|:)[\s\S]*/iy;
const START_RE = /[ \t@]*(?:call[ \t]+)?/iy;
const OWN_WORD_RE = /(?:if|for|set|echo|title|goto|exit|else|start)\b/iy;
/** A value: `%*`, `%~dp0`, `%1`, `%%f`, `%X%`, `%X:a=b%` and `!X!`. */
const HOLE_RE = /%\*|%%?~\w+|%\d|%%\w|%[^%\s:]+(?::[^%\r\n]*)?%|!\w+!/y;
const JOINT_RE = /\^\r?\n/y;
const BLANK_RE = /[ \t]+/y;
const SEPARATOR_RE = /[&|]+/y;
const REDIRECTION_RE = /(?:(?<=[\s&|])\d)?>>?(?:&\d)?/y;
const TARGET_RE = /"[^"\r\n]*"|[^\s&|<>"]+/y;
/** The file that keeps nothing. */
const NO_FILE_RE = /^nul$/i;
const PIPE = "|";
const CHARACTER_RE = /\^?[\s\S]/y;
/** A lookup prints what it found, which no command of the file reads (`for` is not read). */
const LOOKUPS: ReadonlySet<string> = new Set(["where", "where.exe"]);
const EVERY_ARGUMENT = "%*";
const UNREAD_RE = /^[()<%\n]$/;
const UNREAD_IN_QUOTES_RE = /^[%\n]$/;

class BatchLine {
  private readonly line: string;
  private readonly offset: number;
  private readonly found: HostCommand[] = [];
  private words: HostWord[] = [];
  private parts: PartList | undefined;
  private isOwn = false;
  private isQuoted = false;
  /** Whether another command or a file gets the output of the command. */
  private isUsed = false;
  private at = 0;

  constructor(line: string, offset: number) {
    this.line = line;
    this.offset = offset;
  }

  /** The commands of the line; none where it is not read exactly. */
  read(): HostCommand[] {
    this.startCommand();
    while (this.at < this.line.length) {
      if (!(this.isQuoted ? this.readCharacter() : this.readPiece())) {
        return [];
      }
    }
    this.endCommand();
    return this.isQuoted ? [] : this.found;
  }

  /** The text that a pattern matches here, which is then read. */
  private take(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.line)?.[0];
    this.at += found?.length ?? 0;
    return found;
  }

  /** Reads a separator, if one starts here; a pipe uses the output before it. */
  private takeSeparator(): boolean {
    const separator = this.take(SEPARATOR_RE);
    this.isUsed ||= separator === PIPE;
    return separator !== undefined;
  }

  private startCommand(): void {
    this.take(START_RE);
    this.take(REMARK_RE);
    this.isOwn = this.take(OWN_WORD_RE) !== undefined;
  }

  private endWord(): void {
    if (this.parts !== undefined) {
      this.words.push(this.parts.end());
    }
    this.parts = undefined;
  }

  private endCommand(): void {
    this.endWord();
    if (this.words.length > 0 && !this.isOwn) {
      const command = programLookup(this.words, LOOKUPS) ?? { form: "words", words: this.words };
      const isTested = !this.isUsed;
      this.found.push({ ...command, isTested: () => isTested });
    }
    this.isUsed = false;
    this.words = [];
  }

  /** Reads a piece outside quotes; false where its meaning is not known for sure. */
  private readPiece(): boolean {
    const redirection = this.take(REDIRECTION_RE);
    if (redirection !== undefined || this.take(BLANK_RE) !== undefined) {
      this.endWord();
      if (redirection?.includes("&") === false) {
        this.take(BLANK_RE);
        this.isUsed ||= !NO_FILE_RE.test(this.take(TARGET_RE) ?? "");
      }
    } else if (this.takeSeparator()) {
      this.endCommand();
      this.startCommand();
    } else if (this.take(JOINT_RE) === undefined) {
      return this.readCharacter();
    }
    return true;
  }

  /** Reads a value or a character into the word; a quote only opens or closes. */
  private readCharacter(): boolean {
    const start = this.offset + this.at;
    const hole = this.take(HOLE_RE);
    this.parts ??= new PartList();
    if (hole !== undefined) {
      this.parts.open(
        { start, end: this.offset + this.at },
        {
          isMany: hole === EVERY_ARGUMENT,
          isSplit: !this.isQuoted,
        },
      );
      return true;
    }
    const one = this.isQuoted ? this.line[this.at++] : this.take(CHARACTER_RE);
    const isQuote = one === '"';
    this.parts.add(isQuote ? "" : (one?.slice(-1) ?? ""), start, this.offset + this.at);
    this.isQuoted = this.isQuoted !== isQuote;
    return !(this.isQuoted ? UNREAD_IN_QUOTES_RE : UNREAD_RE).test(one ?? "");
  }
}

/** The commands of a batch file (above), in the order of the text. */
export const batchCommands = (text: string): HostCommand[] =>
  [...text.matchAll(LINE_RE)].flatMap(({ 0: line, index }) => new BatchLine(line, index).read());
