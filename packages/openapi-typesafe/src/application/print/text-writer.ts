import type { PrintOptions } from "./print-options.js";

const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;

/** Line breaks as the TypeScript scanner defines them (`isLineBreak`). */
export function isLineBreak(code: number): boolean {
  return (
    code === LINE_FEED ||
    code === CARRIAGE_RETURN ||
    code === LINE_SEPARATOR ||
    code === PARAGRAPH_SEPARATOR
  );
}

/**
 * How many written parts the writer keeps before it joins them into one chunk. Cloudflare's
 * output is millions of parts, and each kept part is a string object the heap holds until the
 * text is read: about 45 MB more peak memory than chunks. Joined every 4096 parts, the parts
 * waiting are at most a few hundred KB, and the chunks are few enough (one per 4096 parts) that
 * joining them costs nothing measurable.
 */
const PARTS_PER_CHUNK = 4096;

/**
 * Output buffer with indentation, modeled on the TypeScript printer's text writer: `write` indents
 * text that starts a line, `rawWrite` never does, and `writeLine` does nothing at the start of a
 * line. Matching these rules is what makes comment re-indentation byte-identical to the original.
 */
export class TextWriter {
  readonly #options: PrintOptions;
  /**
   * The parts written since the last chunk. A string built with `+=` is kept by V8 as a tree of
   * its parts, several times the size of the text, for as long as the text is kept (until the
   * CLI writes it); `join` gives one flat string.
   */
  #parts: string[] = [];
  /** The flat strings of the parts written before, see {@link PARTS_PER_CHUNK}. */
  #chunks: string[] = [];
  /** The indentation of each level written so far, made once per level. */
  readonly #indentStrings: string[] = [];
  #indent = 0;
  #isAtLineStart = true;

  constructor(options: PrintOptions) {
    this.#options = options;
  }

  get indent(): number {
    return this.#indent;
  }

  get options(): PrintOptions {
    return this.#options;
  }

  get text(): string {
    this.#joinParts();
    const text = this.#chunks.join("");
    this.#chunks = [text];
    return text;
  }

  increaseIndent(): void {
    this.#indent++;
  }

  decreaseIndent(): void {
    this.#indent--;
  }

  /** Write text, indenting it first when it starts a line. */
  write(text: string): void {
    if (text.length === 0) {
      return;
    }
    const prefix = this.#isAtLineStart ? this.indentString(this.#indent) : "";
    this.rawWrite(prefix + text);
  }

  /** Write text exactly as given. */
  rawWrite(text: string): void {
    this.#parts.push(text);
    if (this.#parts.length >= PARTS_PER_CHUNK) {
      this.#joinParts();
    }
    this.#updateLineStart(text);
  }

  /** End the current line; does nothing when nothing has been written on it yet. */
  writeLine(): void {
    if (!this.#isAtLineStart) {
      this.rawWrite(this.#options.newLine);
    }
  }

  indentString(level: number): string {
    this.#indentStrings[level] ??= " ".repeat(level * this.#options.indentSize);
    return this.#indentStrings[level];
  }

  #joinParts(): void {
    this.#chunks.push(this.#parts.join(""));
    this.#parts = [];
  }

  // Like TypeScript: any write leaves the writer mid-line unless the text ends with a line break.
  #updateLineStart(text: string): void {
    this.#isAtLineStart = text.length > 0 && isLineBreak(text.charCodeAt(text.length - 1));
  }
}
