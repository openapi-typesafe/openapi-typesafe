import type { HostFrame } from "./host-code-expressions.js";
import { HostFrames } from "./host-code-frames.js";
import {
  BACKQUOTE,
  type CodeLiteral,
  codeLiteralAt,
  type LiteralPrefix,
  literalPrefix,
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
}

const NEWLINE = "\n";
const BACKSLASH = "\\";
const TRIPLE = 3;
const QUOTES = `"'${BACKQUOTE}`;
const OPENERS = "([{";
const CLOSERS = ")]}";
/** The signs that end a value: of a list, a statement, a condition or an alternative. */
const SEPARATORS = ",;?|&";
const MEMBERS = [".", "?."] as const;
/** The signs of two characters before the value of a name (`=>`, `::`). */
const PAIRED_SIGNS: readonly string[] = ["=>", "::"];
/** The signs that make a `=` after them no assignment (`==`, `!=`, `<=`). */
const COMPARISONS = "=!<>";
const NO_PREFIX: LiteralPrefix = { isFormat: false, isRaw: false };
const NAME_RE = /[\w$@-]+/y;
const NAME_START_RE = /[\w$@]/;
const BLANK_RE = /[ \t\r]/;
const REGEXP_RE = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;

export class HostCodeReader {
  private readonly text: string;
  private readonly language: CodeLanguage;
  private readonly frames: HostFrames;
  private at = 0;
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
    if (QUOTES.includes(character)) {
      this.readString(character);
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
    const isBlock = language.hasSlashComments && text.startsWith("/*", at);
    if (!isLine && !isBlock) {
      return false;
    }
    const end = isLine ? text.indexOf(NEWLINE, at) : text.indexOf("*/", at + 2);
    this.at = end < 0 ? text.length : end + (isLine ? 0 : 2);
    return true;
  }

  /** The literal at the current quote: tripled quotes first, as Python and Groovy read them. */
  private literalAt(quote: string, prefix: LiteralPrefix): CodeLiteral | undefined {
    const tripled = quote.repeat(TRIPLE);
    const isTripled = quote !== BACKQUOTE && this.text.startsWith(tripled, this.at);
    const mayBeMultiline = isTripled || quote === BACKQUOTE;
    if (mayBeMultiline && this.hasOpenQuote) {
      return undefined;
    }
    const literal = codeLiteralAt(this.text, this.at, isTripled ? tripled : quote, prefix);
    this.hasOpenQuote ||= mayBeMultiline && literal === undefined;
    return literal;
  }

  private readString(quote: string): void {
    const glued = this.frames.nameEndingAt(this.at);
    const prefix = glued === undefined ? undefined : literalPrefix(glued);
    const literal = this.literalAt(quote, prefix ?? NO_PREFIX);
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
    this.readBracketOrJoin(character);
    return 1;
  }

  private readBracketOrJoin(character: string): void {
    const { at, frames } = this;
    if (OPENERS.includes(character)) {
      frames.open(character);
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
