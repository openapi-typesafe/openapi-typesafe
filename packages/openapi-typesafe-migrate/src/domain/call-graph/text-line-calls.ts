import { closedSet, type OpenEdge } from "../closed-set.js";
import { lineLiterals } from "../host-code-literals.js";
import { commandText } from "../host-command-texts.js";
import { appendAll } from "../list-append.js";
import { findInvocations, type Invocation } from "../shell-invocations/invocation-finder.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { ArgPiece } from "./caller-slots.js";
import type { GraphCall } from "./graph-calls.js";
import { UNCHANGED_WORDS } from "./parameter-shifts.js";
import { namedSegment } from "./shell-bodies.js";
import { appendedEdge, piecesOf } from "./shell-call-pieces.js";
import { readOwnForm } from "./word-reading.js";

/**
 * The calls of a body in a text that no front-end models (docs/architecture/
 * migrate-call-graph.md, "Unmodelled text fails closed"): a CI file, a Jenkinsfile, a manifest
 * or a README, or the lines of a script outside its commands. Each line that names the body is
 * read with the lexer: as it is, the text of its comment, and the text inside each of its
 * quotes (`"gen": "bash gen.sh -it"`). A run of the body there is a call with the words after
 * it; a line that names a script and holds no such run (a Bazel `srcs = ["gen.sh"]`, a name
 * inside a word) is a call the tool did not read. The calls are roots: their forwards are words
 * of callers the project does not show.
 */

/** What the lines name: a script by its last segment, or a function by its name. */
export type LineTarget =
  | { readonly kind: "segment"; readonly segment: string }
  | { readonly kind: "name"; readonly name: string };

/** How a text's lines are read. */
export interface LineReading {
  readonly path: string;
  /**
   * Whether a name in a quoted element of a list of words is a run the tool did not read
   * (`["bash", "gen.sh", "-it"]`): a manifest's lists are data, its scripts are whole strings.
   */
  readonly hasWordLists: boolean;
  /** Whether the file only shows the runs in its lines (`shownCall`). */
  readonly isShown: boolean;
  /** The lines already read as commands of the text, which this reading skips. */
  readonly readLines?: ReadonlySet<number>;
  /**
   * For a document (Markdown and other prose): the code of each line, by its number from 1 (a
   * code span, a line of a fenced block, the command of a `$` prompt). Only that code may run
   * the target, each piece read whole: the prose around a code span is no part of its command.
   */
  readonly codeOfLine?: ((line: number) => readonly string[]) | undefined;
  /**
   * The mark that starts a comment line in the text's language (`#` in shell, Python, Ruby and
   * YAML), where it is known: a whole comment line runs nothing, so it is no caller.
   */
  readonly commentMark?: string | undefined;
}

/** The characters of a name, which a longer name has around the one looked for. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
const NEWLINE = "\n";
/** What follows the quote that closes a string holding a command, or a key: its end. */
const HOLDER_ENDS = ",:;}])";
const UNREAD_SITE: OpenEdge = "unread-site";
/** A letter glued to the quote that opens a string of another kind (`f'…'`, `r"…"`). */
const STRING_PREFIX_RE = /[A-Za-z]/;
const LIST_SEPARATORS = "[,";
const BLANK_RE = /\s/;

/** The numbers of the lines that name `name` as a whole name, from 1. */
function namingLines(text: string, name: string): Map<number, number> {
  const lines = new Map<number, number>();
  let line = 1;
  let counted = 0;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text[at + name.length] ?? "";
    if (NAME_CHARACTER_RE.test(before) || NAME_CHARACTER_RE.test(after)) {
      continue;
    }
    for (let next = text.indexOf(NEWLINE, counted); next >= 0 && next < at; ) {
      line += 1;
      counted = next + 1;
      next = text.indexOf(NEWLINE, counted);
    }
    lines.set(line, counted);
  }
  return lines;
}
/**
 * The indexes of the words of a command that name the target. The line need not be a shell
 * command (`- run: bash gen.sh -it`), so each is read as a run with the words after it; a word
 * that only names it (`chmod +x gen.sh`) then passes words that hold no flag.
 */
function namingWords(invocation: Invocation, target: LineTarget): number[] {
  const isNamed = (value: string) =>
    target.kind === "segment" ? namedSegment(value) === target.segment : value === target.name;
  return invocation.words.flatMap((word, index) => (isNamed(word.value) ? [index] : []));
}

/**
 * Whether what follows the quote that closes a string at `at` ends it. It is read in place: a
 * slice of the rest of the line for each of its N strings would copy the line N times.
 */
function isHolderEnd(line: string, at: number): boolean {
  let index = at;
  while (index < line.length && BLANK_RE.test(line[index] as string)) {
    index += 1;
  }
  return index === line.length || HOLDER_ENDS.includes(line[index] as string);
}

/** The last character before `at` that is no blank, or "". */
function lastNonBlank(text: string, at: number): string {
  let index = at - 1;
  while (index >= 0 && BLANK_RE.test(text[index] as string)) {
    index -= 1;
  }
  return index < 0 ? "" : (text[index] as string);
}

/** A text of a line to read, where each of its characters stands, and how quotes hold it. */
interface LineText {
  readonly text: string;
  /** The offset in the line of the character at `index` of `text`. */
  readonly offsetOf: (index: number) => number;
  readonly isListElement: boolean;
  /**
   * Whether the words of the command are not all in the text: the line goes on past the quotes
   * with more of the string (`'bash gen.sh ' + flags`, `'… %s' % flags`, `f'… {flag}'`).
   */
  readonly isContinued: boolean;
}

/** A text read where it stands, from offset `start` of its line. */
const textAt = (text: string, start: number) => ({
  text,
  offsetOf: (index: number) => start + index,
  isListElement: false,
  isContinued: false,
});

/**
 * The texts of the string literals of a line, decoded as the host language gives them to a
 * shell (host-code-literals.ts), each with whether it is a list element: the line need not
 * be a shell command (`local('bash gen.sh -it')`, `execSync("bash gen.sh \"-it\"")`).
 */
function quotedTexts(line: string): LineText[] {
  return lineLiterals(line).map((literal): LineText => {
    const { text, offsetOf } = commandText({ form: "line", words: [literal.parts] }, true);
    // A prefix glued to the quote makes another kind of string (`f'…'`, `r"…"`).
    const isPrefixed = STRING_PREFIX_RE.test(line[literal.start - 1] ?? "");
    return {
      ...{ text, offsetOf },
      isListElement: LIST_SEPARATORS.includes(lastNonBlank(line, literal.start) || NEWLINE),
      isContinued: isPrefixed || !isHolderEnd(line, literal.end),
    };
  });
}

/** The runs of the target in one text of a line, each a call at `location`. */
function runsIn(text: LineText, target: LineTarget, location: string): GraphCall[] {
  const { invocations } = findInvocations(text.text);
  return invocations.flatMap((invocation) =>
    namingWords(invocation, target).map((at): GraphCall => {
      const word = invocation.words[at] as ShellWord;
      const run = { ...wordRun(invocation, at, location), at: text.offsetOf(word.start) };
      // Words the line adds past the quotes reach the run unread.
      return text.isContinued ? { ...run, edge: UNREAD_SITE } : run;
    }),
  );
}

/** The run of what the word at `at` of a command names, with the words after it. */
export function wordRun(invocation: Invocation, at: number, location: string): GraphCall {
  const reading = { callerWords: UNCHANGED_WORDS, isEditable: false, words: readOwnForm };
  const pieces = piecesOf(invocation, at + 1, reading);
  const edge = appendedEdge(invocation, at);
  return { ...ROOT, path: "", at: invocation.words[at]?.start ?? 0, location, pieces, edge };
}

const ROOT = { from: undefined, isSure: false, isEditable: false } as const;

/**
 * The calls of one naming line: the runs in it as it is and in each of its quotes, all of
 * them, once each. A run in a quoted element of a list of words is a call the tool did not
 * read; a line that names a script and runs it nowhere is one too.
 */
function lineCalls(line: string, target: LineTarget, location: string, reading: LineReading) {
  const whole = textAt(line, 0);
  const quoted = quotedTexts(line).flatMap((part) => {
    const calls = runsIn(part, target, location);
    return calls.length > 0 && part.isListElement && reading.hasWordLists
      ? [unreadCall(location)]
      : calls;
  });
  const byPlace = new Map<number, GraphCall>();
  for (const call of [...runsIn(whole, target, location), ...quoted]) {
    // A run the line holds also as a quote's text (`bash -c "bash gen.sh"`) is read once, as
    // the reading that does not see all its words says, where one does not.
    const known = byPlace.get(call.at);
    byPlace.set(call.at, known?.edge === undefined ? call : known);
  }
  const calls = [...byPlace.values()];
  // A line that names a script inside a word (`srcs = ["gen.sh"]`) runs it unread.
  return calls.length > 0 || target.kind === "name" ? calls : [unreadCall(location)];
}

/** A line that names a script and that the tool did not read as a run of it. */
const unreadCall = (location: string): GraphCall => ({
  ...ROOT,
  path: "",
  at: 0,
  location,
  pieces: [],
  edge: "unread-site",
});

/**
 * The calls of one line of a document: the runs in each piece of its code, read whole. A piece
 * that names a script and runs it nowhere is a call the tool did not read; prose is none.
 */
function documentLineCalls(
  line: string,
  code: readonly string[],
  target: LineTarget,
  location: string,
) {
  const name = target.kind === "segment" ? target.segment : target.name;
  return code.flatMap((piece) => {
    const text = textAt(piece, line.indexOf(piece));
    const calls = runsIn(text, target, location);
    const isNamed = target.kind === "segment" && namingLines(piece, name).size > 0;
    return calls.length > 0 || !isNamed ? calls : [unreadCall(location)];
  });
}

/**
 * A call that a file shows: a caller the body has, whose old flags are no words it gets, so
 * none keeps a name; the check at the exit of the plan gives their step (call-flag-accounting.ts).
 * The words that a program does not show may be flags of a run; those of a document are none.
 */
function shownCall(call: GraphCall, isDocument: boolean): GraphCall {
  const isKept = ({ value }: ArgPiece & { kind: "written" }) =>
    !isDocument && passedFlags([value]).items.length === 0;
  const pieces = call.pieces.map(
    (piece): ArgPiece =>
      piece.kind === "written" && !isKept(piece)
        ? { kind: "written", value: "", isOneField: true }
        : piece,
  );
  return { ...call, pieces, edge: isDocument ? undefined : call.edge, isShown: true };
}

/** A `#!` line names the program that runs the file: it is no comment. */
const SHEBANG = "#!";

/** Whether a line is a whole comment of its language, where the comment mark is known. */
export function isCommentLine(line: string, mark: string | undefined): boolean {
  const code = line.trimStart();
  return mark !== undefined && code.startsWith(mark) && !code.startsWith(SHEBANG);
}

/** The calls of the target in the lines of `text` (above). */
export function textLineCalls(text: string, target: LineTarget, reading: LineReading) {
  const name = target.kind === "segment" ? target.segment : target.name;
  const calls: GraphCall[] = [];
  for (const [line, start] of namingLines(text, name)) {
    if (reading.readLines?.has(line) === true) {
      continue;
    }
    const end = text.indexOf(NEWLINE, start);
    const lineText = text.slice(start, end < 0 ? undefined : end);
    if (isCommentLine(lineText, reading.commentMark)) {
      continue;
    }
    const location = `${reading.path}:${line}`;
    const code = reading.codeOfLine?.(line);
    const found =
      code === undefined
        ? lineCalls(lineText, target, location, reading)
        : documentLineCalls(lineText, code, target, location);
    appendAll(
      calls,
      found.map((call) => {
        const placed = { ...call, path: reading.path, at: start + call.at };
        return reading.isShown ? shownCall(placed, code !== undefined) : placed;
      }),
    );
  }
  return calls;
}

/** A word that is one variable: `$ARGS`, `${ARGS}`, a make `$(ARGS)`. */
const VARIABLE_WORD_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}|\(([A-Za-z_]\w*)\))$/;
const QUOTES_RE = /["']/g;
const BLANKS_RE = /\s+/;
const ASSIGN = "=";
/** The characters of make's assignment operators before their `=` (`:=`, `?=`, `+=`, `!=`). */
const OPERATOR_CHARACTERS = ":?+!";
/** The words that may come before an assigned name: `export`, make's `override`, `local`. */
const DECLARERS: ReadonlySet<string> = new Set([
  ...["export", "override", "local", "readonly", "declare"],
]);

/** A name with the operator characters before its `=` taken off its end. */
function withoutOperator(word: string): string {
  let end = word.length;
  while (end > 0 && OPERATOR_CHARACTERS.includes(word[end - 1] as string)) {
    end -= 1;
  }
  return word.slice(0, end);
}

/**
 * The words the assignments of a variable in a text give it (`ARGS = -it` in a Makefile,
 * `ARGS="-it"` in a script), split at blanks: the old flags a use of it may pass are named.
 */
function assignedWords(text: string, name: string): string[] {
  return text.split(NEWLINE).flatMap((line) => {
    const [head, ...rest] = line.split(ASSIGN);
    // The operator may stand apart from the name: `ARGS := -it`.
    const words = withoutOperator((head ?? "").trimEnd())
      .trim()
      .split(BLANKS_RE);
    const target = words.at(-1) ?? "";
    const isAssignment =
      rest.length > 0 && target === name && words.slice(0, -1).every((w) => DECLARERS.has(w));
    return isAssignment ? rest.join(ASSIGN).replace(QUOTES_RE, "").split(BLANKS_RE) : [];
  });
}

/**
 * A call of another file with the old flags that the assignments in that file's text give the
 * variables its words are (`bash gen.sh $(ARGS)` after `ARGS = -it`).
 */
export function withAssignedFlags(call: GraphCall, text: string): GraphCall {
  const assigned = call.pieces.flatMap((piece) => {
    const match = piece.kind === "written" ? VARIABLE_WORD_RE.exec(piece.value) : null;
    const name = match?.[1] ?? match?.[2] ?? match?.[3];
    return name === undefined ? [] : assignedWords(text, name);
  });
  const flags = passedFlags(assigned).items;
  return flags.length === 0 ? call : { ...call, passed: closedSet(flags) };
}
