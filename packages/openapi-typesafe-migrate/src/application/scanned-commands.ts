import { lineLocator } from "../domain/text-lines.js";
import { documentCode, isDocumentFile } from "./document-code.js";
import { HostFiles, isProgramFile } from "./host-files.js";
import { isNonRunFile, nonCommandLines } from "./non-run-files.js";
import { holdsRecipes } from "./project-file-names.js";

/**
 * The commands that the lines of any text file may hold, for the check at the exit of a plan
 * (call-flag-accounting.ts). No language is modelled here: quotes and brackets part the words of
 * a line, a list operator ends a command, and a line that goes on is read with the next one. A
 * program's lists and strings over several lines are read by its own reader (host-files.ts).
 */

/** The words of one command, and the line of each. */
export interface ScannedCommand {
  readonly words: readonly string[];
  readonly lines: readonly number[];
}

const NEWLINE = "\n";
/**
 * A list operator, the brackets of a definition (`gen() {`), the start of a template (`{{pm}}`),
 * or a word: what blanks, quotes, brackets and backslashes leave. One `&` is part of a word (a URL
 * holds it).
 */
const TOKEN_RE = /;|\(\)|&&|\|\|?|\{\{|(?:[^\s'"`(),[\]{}\\;|&]|&(?!&))+/g;
const OPERATORS: ReadonlySet<string> = new Set([";", "()", "&&", "||", "|"]);
/** The marks that carry a command to the next line in a shell and in cmd. */
const CONTINUATIONS: readonly string[] = ["\\", "^"];
/** PowerShell's mark, which also closes a substitution: it goes on where no other opens it. */
const BACKQUOTE = "`";
const PAIR = 2;
const INDENTED_RE = /^\s/;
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

/** Collects the commands of texts fed piece by piece. */
class CommandScan {
  readonly found: ScannedCommand[] = [];
  private words: string[] = [];
  private lines: number[] = [];

  /** Reads a piece of text; the command at its end goes on in the next piece. */
  feed(text: string, lineAt: (index: number) => number): void {
    for (const match of text.matchAll(TOKEN_RE)) {
      if (OPERATORS.has(match[0])) {
        this.end();
      } else {
        this.words.push(match[0]);
        this.lines.push(lineAt(match.index));
      }
    }
  }

  end(): void {
    if (this.words.length > 0) {
      this.found.push({ words: this.words, lines: this.lines });
    }
    this.words = [];
    this.lines = [];
  }
}

/** The commands of a document: those of its code, each code span a text of its own. */
function documentCommands(scan: CommandScan, lines: readonly string[]): void {
  for (const [index, pieces] of documentCode(lines).entries()) {
    const line = lines[index] ?? "";
    for (const piece of pieces) {
      scan.feed(piece, () => index + 1);
      if (piece !== line || !isContinued(line)) {
        scan.end();
      }
    }
  }
}

/** The commands of the lines of a file, but for its comments and word lists. */
function lineCommands(scan: CommandScan, path: string, lines: readonly string[]): void {
  const skipped = nonCommandLines(path, lines);
  const isJust = holdsRecipes(path);
  let depth = 0;
  let start = 0;
  for (const [index, line] of lines.entries()) {
    if (skipped.has(index)) {
      continue;
    }
    scan.feed(line, () => index + 1);
    // A dependency of a recipe and a shell array may break their lines inside the brackets.
    const isList = (isJust && !INDENTED_RE.test(line)) || ARRAY_RE.test(line);
    const opened = countOf(line, "(") - countOf(line, ")");
    const isInList = depth > 0 ? index - start < MAX_LIST_LINES : isList;
    start = depth > 0 ? start : index;
    depth = isInList ? Math.max(depth + opened, 0) : 0;
    if (depth === 0 && !isContinued(line)) {
      scan.end();
    }
  }
}

/** The commands of the lists and strings that a program writes over several lines. */
function programCommands(scan: CommandScan, path: string, text: string): void {
  const lineOf = lineLocator(text);
  for (const { text: command, offset, offsetOf } of new HostFiles(undefined).textsOf(path, text)) {
    const placeOf = offsetOf ?? ((index: number) => offset + index);
    let start = 0;
    for (const line of command.split(NEWLINE)) {
      const from = start;
      scan.feed(line, (index) => lineOf(placeOf(from + index)));
      start += line.length + 1;
      if (!isContinued(line)) {
        scan.end();
      }
    }
    scan.end();
  }
}

/** The commands a file may hold (above); none for a file that never runs its text. */
export function scannedCommands(path: string, text: string): readonly ScannedCommand[] {
  const scan = new CommandScan();
  const lines = text.split(NEWLINE);
  if (isDocumentFile(path)) {
    documentCommands(scan, lines);
  } else if (!isNonRunFile(path, "")) {
    // The mark of a generated file is no reason here: a program that a tool wrote still runs.
    lineCommands(scan, path, lines);
    scan.end();
    if (isProgramFile(path)) {
      programCommands(scan, path, text);
    }
  }
  scan.end();
  return scan.found;
}
