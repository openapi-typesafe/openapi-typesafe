import { bodiesEnd } from "./shell-lexer/heredoc-lines.js";
import { lineHeredocs } from "./shell-lexer/structure-scan.js";
import { type PlacedCharacters, sliceCharacters } from "./source/embedded-script.js";

/**
 * The instructions of a Dockerfile as Docker's parser reads them, before any instruction reads its
 * arguments: an escape character at the end of a line (`\`, or the one the `# escape=` parser
 * directive sets, "`" in Windows images) continues the instruction on the next line, the escape
 * and the line break taken off; empty and comment lines inside a continued instruction are left
 * out; and the here-document bodies of `RUN`, `COPY` and `ADD` follow their line. Each
 * instruction is one text, each character placed where it is written, so every instruction, in
 * shell or exec form, reads its words by one rule whatever the escape character. `ONBUILD RUN …`
 * holds an instruction that an image built `FROM` this one runs: it is read as that instruction,
 * its text from the held keyword on, so its shell and exec forms, flags and here-documents are
 * read as they are without `ONBUILD`.
 */

const DEFAULT_ESCAPE = "\\";
const HEREDOC_MARK = "<<";
/** A parser directive: `# name=value` on one of the first lines, before anything else. */
const DIRECTIVE_RE = /^#[ \t]*([A-Za-z]+)[ \t]*=[ \t]*(\S+)[ \t]*$/;
const ESCAPE_DIRECTIVE = "escape";
const LINE_BREAK = "\n";
const CARRIAGE_RETURN = "\r";
const COMMENT = "#";
const KEYWORD_RE = /^[ \t]*(\S+)/;
/** The trigger keyword that holds another instruction, with the blanks after it. */
const TRIGGER_RE = /^[ \t]*ONBUILD[ \t]+/i;
/** The instructions that Docker gives here-documents to. */
const HEREDOC_INSTRUCTIONS: ReadonlySet<string> = new Set(["RUN", "COPY", "ADD"]);

/** The escape character of a Dockerfile, which its `escape` parser directive may set. */
export function escapeCharacter(text: string): string {
  for (const line of text.split(LINE_BREAK)) {
    const directive = DIRECTIVE_RE.exec(line.replace(CARRIAGE_RETURN, ""));
    if (directive === null) {
      return DEFAULT_ESCAPE;
    }
    if (directive[1]?.toLowerCase() === ESCAPE_DIRECTIVE) {
      return directive[2] as string;
    }
  }
  return DEFAULT_ESCAPE;
}

/**
 * One instruction: its keyword in upper case (`run` and `Run` are `RUN`, as BuildKit matches
 * keywords without regard to case), and its text from the start of its line; for one that
 * `ONBUILD` holds, from its own keyword on, and `isTriggered`.
 */
export interface DockerInstruction {
  readonly keyword: string;
  readonly text: PlacedCharacters;
  readonly isTriggered: boolean;
}

/** A line of the file: where it starts and where its text ends, before its line break. */
interface Line {
  readonly start: number;
  readonly end: number;
}

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  for (let start = 0; start < text.length; ) {
    const lineBreak = text.indexOf(LINE_BREAK, start);
    const end = lineBreak === -1 ? text.length : lineBreak;
    lines.push({ start, end: text[end - 1] === CARRIAGE_RETURN ? end - 1 : end });
    start = end + 1;
  }
  return lines;
}

/** Whether a line holds no instruction text: only blanks, or a comment. */
const isSkipped = (text: string, { start, end }: Line): boolean => {
  const content = text.slice(start, end).trim();
  return content === "" || content.startsWith(COMMENT);
};

/** Where the escape that continues a line is, or undefined when the line is not continued. */
function continuationAt(
  text: string,
  { start, end }: Line,
  escapeMark: string,
): number | undefined {
  const content = text.slice(start, end).trimEnd();
  return content.endsWith(escapeMark) ? start + content.length - escapeMark.length : undefined;
}

/** A text being built from parts of the file, each character with its offset. */
interface TextBuilder {
  text: string;
  readonly offsets: number[];
  readonly ends: number[];
}

function append(builder: TextBuilder, text: string, start: number, end: number): void {
  builder.text += text.slice(start, end);
  for (let at = start; at < end; at++) {
    builder.offsets.push(at);
    builder.ends.push(at + 1);
  }
}

/** The instruction that starts at line `first`, and the index of the line after it. */
function instructionAt(text: string, lines: readonly Line[], first: number, escapeMark: string) {
  const builder: TextBuilder = { text: "", offsets: [], ends: [] };
  let index = first;
  for (;;) {
    const line = lines[index] as Line;
    const escapeAt = continuationAt(text, line, escapeMark);
    append(builder, text, line.start, escapeAt ?? line.end);
    index++;
    while (
      escapeAt !== undefined &&
      index < lines.length &&
      isSkipped(text, lines[index] as Line)
    ) {
      index++;
    }
    if (escapeAt === undefined || index >= lines.length) {
      return { builder, next: index };
    }
  }
}

/** The line index that holds `offset`, from `from` on. */
function lineIndexAt(lines: readonly Line[], from: number, offset: number): number {
  const found = lines.findIndex((line, index) => index >= from && line.start >= offset);
  return found === -1 ? lines.length : found;
}

/** The length of the `ONBUILD` that starts an instruction's text, 0 for none. */
const triggerLength = (text: string): number => TRIGGER_RE.exec(text)?.[0].length ?? 0;

/** The keyword of an instruction in upper case, the held one for `ONBUILD`. */
const keywordOf = (text: string): string =>
  (KEYWORD_RE.exec(text.slice(triggerLength(text)))?.[1] ?? "").toUpperCase();

/**
 * An instruction read, its text without the `ONBUILD` that holds it. The keyword is put in upper
 * case in the text too, of the same length, so a shell-form `run npx …` reads as `RUN npx …`.
 */
function instructionOf(keyword: string, built: TextBuilder): DockerInstruction {
  const start = triggerLength(built.text);
  const rest = sliceCharacters(built, start);
  const upper = rest.text.replace(KEYWORD_RE, (written) => written.toUpperCase());
  return { keyword, text: { ...rest, text: upper }, isTriggered: start > 0 };
}

/** Adds the here-document bodies that an instruction opens; the index of the line after them. */
function withBodies(text: string, lines: readonly Line[], read: ReturnType<typeof instructionAt>) {
  const keyword = keywordOf(read.builder.text);
  // Only a line with `<<` can open a here-document: no other line is split into words here.
  const isOpening = HEREDOC_INSTRUCTIONS.has(keyword) && read.builder.text.includes(HEREDOC_MARK);
  const pending = isOpening ? lineHeredocs(read.builder.text) : [];
  const bodyStart = lines[read.next]?.start;
  if (pending.length === 0 || bodyStart === undefined) {
    return { keyword, next: read.next };
  }
  const { end } = bodiesEnd(text, bodyStart, text.length, pending);
  // The line break after the instruction's line belongs to it, so the shell sees the bodies.
  append(read.builder, text, (lines[read.next - 1] as Line).end, end);
  return { keyword, next: lineIndexAt(lines, read.next, end) };
}

/** The instructions of a Dockerfile, in order; comment lines and parser directives are none. */
export function dockerInstructions(text: string): DockerInstruction[] {
  const escapeMark = escapeCharacter(text);
  const lines = linesOf(text);
  const instructions: DockerInstruction[] = [];
  for (let index = 0; index < lines.length; ) {
    if (isSkipped(text, lines[index] as Line)) {
      index++;
      continue;
    }
    const read = instructionAt(text, lines, index, escapeMark);
    const { keyword, next } = withBodies(text, lines, read);
    instructions.push(instructionOf(keyword, read.builder));
    index = next;
  }
  return instructions;
}
