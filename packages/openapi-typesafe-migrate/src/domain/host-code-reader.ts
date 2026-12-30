import type { HostFrame } from "./host-code-expressions.js";
import { HostFrames } from "./host-code-frames.js";
import {
  type CodeLiteral,
  codeLiteralAt,
  type LiteralPrefix,
  literalPrefix,
  mayBeMultiline,
  NO_PREFIX,
  quoteAt,
} from "./host-code-literals.js";

/**
 * One pass over a program or a data file that gives the strings, the lists and the calls it holds
 * (docs/architecture/migrate-call-graph.md, "One reading of a host file"). It reads what
 * JavaScript, Python, Ruby, Groovy, JSON and TOML share: quotes, brackets, separators, names and
 * the comments of the language.
 */

/** The comments of a file's language. */
export interface CodeLanguage {
  readonly hasHashComments: boolean;
  /** Whether it has `//` and block comments; then a `/` may also start a regular expression. */
  readonly hasSlashComments: boolean;
  /** Whether a string in backquotes has no escapes (Go). */
  readonly hasRawBackquotes?: boolean;
  /** Whether a `[name]` line starts an object that ends at the next one (TOML). */
  readonly hasSections?: boolean;
}

const NEWLINE = "\n";
const COMMENT_END = "*/";
const BACKSLASH = "\\";
const BACKQUOTE = "`";
const OPENERS = "([{";
const CLOSERS = ")]}";
/** The signs that end a value: of a list, a statement, a condition or an alternative. */
const SEPARATORS = ",;?|&";
const MEMBERS = [".", "?."] as const;
/** The signs of two characters before the value of a name (`=>`, `::`). */
const PAIRED_SIGNS: readonly string[] = ["=>", "::"];
/** The signs that make a `=` after them no assignment (`==`, `!=`, `<=`). */
const COMPARISONS = "=!<>";
const NAME_RE = /[\w$@-]+/y;
const NAME_START_RE = /[\w$@]/;
const BLANK_RE = /[ \t\r]/;
/** The header of a TOML table, with nothing else on its line. */
const SECTION_RE = /\[[^\n#]*\][ \t]*(?=#|\r?$)/my;
const REGEXP_RE = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;

export class HostCodeReader {
  private readonly text: string;
  private readonly language: CodeLanguage;
  private readonly frames: HostFrames;
  private at = 0;
  /** Where each mark is next (`nextOf`). */
  private readonly marks = new Map<string, number>();
  /** Whether a quote that may span lines was never closed: then no later one is. */
  private hasOpenQuote = false;

  /** `onFrame` gets each bracket's values when it closes, and those of the top one by one. */
  constructor(text: string, language: CodeLanguage, onFrame: (frame: HostFrame) => void) {
    this.text = text;
    this.language = language;
    this.frames = new HostFrames(onFrame);
  }

  read(): void {
    while (this.at < this.text.length) {
      this.readOne(this.text[this.at] as string);
    }
    this.frames.end(this.at);
  }

  private readOne(character: string): void {
    if (this.skipBlank(character) || this.skipComment()) {
      return;
    }
    const quote = quoteAt(this.text, this.at);
    if (quote !== undefined) {
      this.readString(quote);
    } else if (NAME_START_RE.test(character)) {
      this.readName();
    } else if (character === BACKSLASH) {
      // An escape outside a string (a shell word, a regular expression) opens none.
      this.at += 2;
    } else {
      this.at += this.readSign(character);
    }
  }

  private skipBlank(character: string): boolean {
    const isBreak = character === NEWLINE;
    if (isBreak) {
      this.frames.endLine();
    }
    const isBlank = isBreak || BLANK_RE.test(character);
    this.at += isBlank ? 1 : 0;
    return isBlank;
  }

  private skipComment(): boolean {
    const { text, at, language } = this;
    const isLine =
      (language.hasHashComments && text[at] === "#") ||
      (language.hasSlashComments && text.startsWith("//", at));
    const isBlock = language.hasSlashComments && text.startsWith("/*", at) && !this.isMediaType();
    if (!isLine && !isBlock) {
      return false;
    }
    const end = isLine ? text.indexOf(NEWLINE, at) : text.indexOf(COMMENT_END, at + 2);
    this.at = end < 0 ? text.length : end + (isLine ? 0 : 2);
    return true;
  }

  /** Whether a `/*` is glued to a name and closed nowhere on its line: `image/*` in JSX text. */
  private isMediaType(): boolean {
    const isClosed = this.nextOf(COMMENT_END, this.at + 2) < this.nextOf(NEWLINE, this.at);
    return this.frames.nameEndingAt(this.at) !== undefined && !isClosed;
  }

  /** Where a mark is next, or Infinity; searched once for all the offsets before it. */
  private nextOf(mark: string, from: number): number {
    let next = this.marks.get(mark) ?? -1;
    if (next < from) {
      const found = this.text.indexOf(mark, from);
      next = found < 0 ? Number.POSITIVE_INFINITY : found;
      this.marks.set(mark, next);
    }
    return next;
  }

  /** Whether a quote that goes on over lines stands after a word of a text (`the \` key`). */
  private isInProse(quote: string, { end }: CodeLiteral): boolean {
    const isApart = this.frames.hasName() && this.frames.nameEndingAt(this.at) === undefined;
    return isApart && quote === BACKQUOTE && this.text.slice(this.at, end).includes(NEWLINE);
  }

  /** The literal that a quote opens here; none after one that nothing closed. */
  private literalAt(quote: string, prefix: LiteralPrefix): CodeLiteral | undefined {
    const isMultiline = mayBeMultiline(quote);
    if (isMultiline && this.hasOpenQuote) {
      return undefined;
    }
    const literal = codeLiteralAt(this.text, this.at, quote, prefix);
    this.hasOpenQuote ||= isMultiline && literal === undefined;
    return literal;
  }

  private readString(quote: string): void {
    const glued = this.frames.nameEndingAt(this.at);
    const prefix = glued === undefined ? undefined : literalPrefix(glued);
    const isRaw = quote === BACKQUOTE && this.language.hasRawBackquotes === true;
    const read = this.literalAt(quote, prefix ?? { ...NO_PREFIX, isRaw });
    const literal = read === undefined || this.isInProse(quote, read) ? undefined : read;
    if (literal !== undefined) {
      this.frames.addString(literal.parts, prefix !== undefined);
    }
    this.at = literal?.end ?? this.at + 1;
  }

  private readName(): void {
    NAME_RE.lastIndex = this.at;
    const [name] = NAME_RE.exec(this.text) ?? [this.text[this.at] as string];
    this.frames.addName(name, this.at);
    this.at += name.length;
  }

  /** Reads a sign; gives its length. */
  private readSign(character: string): number {
    const { text, at, frames } = this;
    const member = MEMBERS.find((one) => text.startsWith(one, at));
    const paired = PAIRED_SIGNS.find((one) => text.startsWith(one, at));
    if (member !== undefined && text[at + 1] !== text[at]) {
      frames.member();
      return member.length;
    }
    if (paired !== undefined || this.isAssignment(character)) {
      frames.key();
      return paired?.length ?? 1;
    }
    if (character === "/") {
      const length = this.regularExpressionLength();
      frames.addOpen(at);
      return length;
    }
    SECTION_RE.lastIndex = at;
    const section = this.language.hasSections === true ? SECTION_RE.exec(text) : null;
    if (section !== null && frames.startSection(at)) {
      return section[0].length;
    }
    this.readBracketOrJoin(character);
    return 1;
  }

  private readBracketOrJoin(character: string): void {
    const { at, frames } = this;
    if (OPENERS.includes(character)) {
      frames.open(character, at);
    } else if (CLOSERS.includes(character)) {
      frames.close(at);
    } else if (SEPARATORS.includes(character)) {
      frames.endValue();
    } else if (character === "+") {
      frames.join(at);
    } else if (character !== "%" || !frames.fill()) {
      frames.openName();
    }
  }

  private isAssignment(character: string): boolean {
    const { text, at } = this;
    const isSign = character === "=" || character === ":";
    return isSign && text[at + 1] !== "=" && !COMPARISONS.includes(text[at - 1] ?? " ");
  }

  /** The length of the regular expression at the current `/`, or 1 for a division. */
  private regularExpressionLength(): number {
    REGEXP_RE.lastIndex = this.at;
    const mayStart = this.language.hasSlashComments && !this.frames.hasValue();
    return (mayStart ? REGEXP_RE.exec(this.text)?.[0].length : undefined) ?? 1;
  }
}
