import { lineLiterals } from "../domain/host-code-literals.js";
import type { HostText } from "../domain/host-command-texts.js";
import { lineLocator } from "../domain/text-lines.js";
import { documentCode, isDocumentFile } from "./document-code.js";
import { type HostFiles, isProgramFile } from "./host-files.js";
import { isNonRunFile, nonCommandLines } from "./non-run-files.js";
import { commentMarkOf } from "./project-file-names.js";

/**
 * The commands that the lines of any text file may hold, for the check at the exit of a plan
 * (call-flag-accounting.ts). No language is modelled here: quotes and brackets part the words of
 * a line, a list operator ends a command, and a line that goes on is read with the next one. A
 * program's lists and strings over several lines are read by its own reader (host-files.ts).
 */

/** The words of one command, and where each stands: its offset in the file and its line. */
export interface ScannedCommand {
  readonly words: readonly string[];
  readonly offsets: readonly number[];
  readonly lines: readonly number[];
}

const NEWLINE = "\n";
/**
 * A list operator, the brackets of a definition (`gen() {`), the start of a template (`{{pm}}`),
 * or a word: what blanks, quotes, brackets and backslashes leave, with one `&` of a URL.
 */
const TOKEN_RE = /;|\(\)|&&|\|\|?|\{\{|(?:[^\s'"`(),[\]{}\\;|&]|&(?!&))+/g;
const OPERATORS: ReadonlySet<string> = new Set([";", "()", "&&", "||", "|"]);
/** The marks that carry a command to the next line in a shell and in cmd. */
const CONTINUATIONS: readonly string[] = ["\\", "^"];
/** PowerShell's mark, which also closes a substitution: it goes on where no other opens it. */
const BACKQUOTE = "`";
const PAIR = 2;
const LIST_SEPARATOR = ",";
const JSON_EXTENSION = ".json";
/** The start of a shell array: `args=(`, `args+=(`. */
const ARRAY_RE = /=\(/;
/** The lines read as one list; past them a bracket is taken for one that nothing closes. */
const MAX_LIST_LINES = 50;

const countOf = (text: string, character: string): number => text.split(character).length - 1;

/** Whether the command of a line goes on in the next line (above). */
function isContinued(line: string): boolean {
  const end = line.trimEnd();
  const isOpenQuote = end.endsWith(BACKQUOTE) && countOf(end, BACKQUOTE) % PAIR === 1;
  return isOpenQuote || CONTINUATIONS.some((mark) => end.endsWith(mark));
}

/** A key of a JSON object: it names what follows, also where it is the name of a script. */
const JSON_KEY_RE = /"[^"\\\n]*"(?=\s*:)/g;
const blanksOf = (text: string): string => " ".repeat(text.length);

const isLine = (text: string): boolean => /^\w\S*\s+\S/.test(text);

/** Where each string of a line starts that is a command of its own after another one. */
function commandStarts(line: string): number[] {
  const strings = lineLiterals(line);
  return strings.slice(1).flatMap(({ start, end }, index) => {
    const before = strings[index] as (typeof strings)[number];
    const isNext = line.slice(before.end, start).trim() === LIST_SEPARATOR;
    const isPair = [before, { start, end }].every((one) =>
      isLine(line.slice(one.start + 1, one.end)),
    );
    return isNext && isPair ? [start] : [];
  });
}

/** A line without the comment at its end, where `mark` stands after a blank outside quotes. */
function withoutComment(line: string, mark: string | undefined): string {
  const at = mark === undefined ? -1 : line.search(/\s#\s/);
  const code = line.slice(0, Math.max(at, 0));
  const isQuoted = ["'", '"'].some((quote) => countOf(code, quote) % PAIR === 1);
  return at < 0 || isQuoted ? line : code;
}

/** Collects the commands of texts fed piece by piece. */
class CommandScan {
  readonly found: ScannedCommand[] = [];
  private words: string[] = [];
  private offsets: number[] = [];
  private readonly lineOf: (offset: number) => number;

  constructor(text: string) {
    this.lineOf = lineLocator(text);
  }

  /** Reads a piece of text; `goesOn` says whether its last command does in the next piece. */
  feed(text: string, offsetAt: (index: number) => number, goesOn: boolean): void {
    for (const match of text.matchAll(TOKEN_RE)) {
      if (OPERATORS.has(match[0])) {
        this.end();
      } else {
        this.words.push(match[0]);
        this.offsets.push(offsetAt(match.index));
      }
    }
    if (!goesOn) {
      this.end();
    }
  }

  end(): void {
    if (this.words.length > 0) {
      const { words, offsets } = this;
      this.found.push({ words, offsets, lines: offsets.map(this.lineOf) });
    }
    this.words = [];
    this.offsets = [];
  }
}

/** Where a word at a column of a line of a text stands in its source. */
type PlaceOf = (line: number, column: number) => number;

/** The places of an edited text in its source (above): an edit puts a word for a word. */
function wordPlaces(text: string, source: string): PlaceOf {
  const before = source.split(NEWLINE);
  let next = 0;
  const places = text.split(NEWLINE).map((line, number) => {
    const start = next;
    const written = before[number] ?? line;
    next += written.length + 1;
    if (line === written) {
      return (column: number) => start + column;
    }
    const words = [...written.matchAll(TOKEN_RE)];
    const known = new Map([...line.matchAll(TOKEN_RE)].map((one, at) => [one.index, words[at]]));
    return (column: number) => start + (known.get(column)?.index ?? 0);
  });
  return (line, column) => places[line]?.(column) ?? 0;
}

/** The commands of a document: those of its code, each code span a text of its own. */
function documentCommands(scan: CommandScan, lines: readonly string[], placeOf: PlaceOf): void {
  for (const [index, pieces] of documentCode(lines).entries()) {
    const line = lines[index] ?? "";
    for (const piece of pieces) {
      const from = line.indexOf(piece);
      const goesOn = piece === line && isContinued(line);
      scan.feed(piece, (at) => placeOf(index, from + at), goesOn);
    }
  }
}

/** The commands of the lines of a file, but for its comments and word lists. */
function lineCommands(scan: CommandScan, path: string, text: string, placeOf: PlaceOf): void {
  const lines = text.split(NEWLINE);
  const skipped = nonCommandLines(path, lines);
  const mark = commentMarkOf(path);
  let depth = 0;
  let start = 0;
  for (const [index, line] of lines.entries()) {
    if (skipped.has(index)) {
      continue;
    }
    const opened = countOf(line, "(") - countOf(line, ")");
    const isInList = depth > 0 ? index - start < MAX_LIST_LINES : ARRAY_RE.test(line);
    start = depth > 0 ? start : index;
    depth = isInList ? Math.max(depth + opened, 0) : 0;
    const written = withoutComment(line, mark);
    const code = path.endsWith(JSON_EXTENSION) ? written.replace(JSON_KEY_RE, blanksOf) : written;
    let from = 0;
    for (const end of [...commandStarts(code), code.length]) {
      const at = from;
      const goesOn = end === code.length && (depth > 0 || isContinued(code));
      scan.feed(code.slice(from, end), (inPiece) => placeOf(index, at + inPiece), goesOn);
      from = end;
    }
  }
}

/** The commands of the lists and strings that a program writes over several lines. */
function programCommands(scan: CommandScan, texts: readonly HostText[]): void {
  for (const { text: command, offset, offsetOf } of texts) {
    scan.end();
    const placeOf = offsetOf ?? ((index: number) => offset + index);
    let next = 0;
    for (const line of command.split(NEWLINE)) {
      const start = next;
      next += line.length + 1;
      scan.feed(line, (index) => placeOf(start + index), isContinued(line));
    }
  }
}

/**
 * The commands a file may hold (above), each word at its place in the `source`, the text before the
 * edits; none for a file that never runs its text.
 */
export function scannedCommands(
  path: string,
  { text, source }: { readonly text: string; readonly source: string },
  hosts: HostFiles,
): readonly ScannedCommand[] {
  const scan = new CommandScan(source);
  const placeOf = wordPlaces(text, source);
  if (isDocumentFile(path)) {
    documentCommands(scan, text.split(NEWLINE), placeOf);
  } else if (!isNonRunFile(path, "")) {
    // The mark of a generated file is no reason here: a program that a tool wrote still runs.
    lineCommands(scan, path, text, placeOf);
    if (isProgramFile(path)) {
      programCommands(scan, hosts.textsOf(path, source));
    }
  }
  scan.end();
  return scan.found;
}
