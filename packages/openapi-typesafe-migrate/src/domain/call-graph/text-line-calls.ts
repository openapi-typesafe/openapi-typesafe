import { closedSet } from "../closed-set.js";
import { findInvocations, type Invocation } from "../shell-invocations/invocation-finder.js";
import { lexShell, wordsOf } from "../shell-lexer/shell-lexer.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import type { GraphCall } from "./caller-graph.js";
import { appendedEdge, piecesOf } from "./shell-call-pieces.js";
import { namedSegment } from "./shell-calls.js";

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
  /** The lines already read as commands of the text, which this reading skips. */
  readonly readLines?: ReadonlySet<number>;
}

/** The characters of a name, which a longer name has around the one looked for. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
const NEWLINE = "\n";
const COMMENT = "#";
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

/** Whether the word at `at` of a command runs the target. */
function runsTarget(invocation: Invocation, at: number, target: LineTarget): boolean {
  const value = invocation.words[at]?.value ?? "";
  return target.kind === "segment" ? namedSegment(value) === target.segment : value === target.name;
}

/** The last character before `at` that is no blank, or "". */
function lastNonBlank(text: string, at: number): string {
  let index = at - 1;
  while (index >= 0 && BLANK_RE.test(text[index] as string)) {
    index -= 1;
  }
  return index < 0 ? "" : (text[index] as string);
}

/** A text of a line to read, and whether it is a quoted element of a list of words. */
interface LineText {
  readonly text: string;
  readonly isListElement: boolean;
}

/**
 * The texts inside the quotes of a text, as the lexer reads its words, each with whether it is
 * a list element: the text need not be a shell command (`local('bash gen.sh -it')`).
 */
function quotedTexts(text: string): LineText[] {
  const words = wordsOf(lexShell({ text }).tokens);
  const quoted = words.flatMap(({ parts }) => parts.filter(isQuoted));
  return quoted.map(({ span, body }) => ({
    text: text.slice(body.start, body.end),
    isListElement: LIST_SEPARATORS.includes(lastNonBlank(text, span.start) || NEWLINE),
  }));
}

const isQuoted = (
  part: WordPart,
): part is Extract<WordPart, { kind: "double-quoted" | "single-quoted" }> =>
  part.kind === "double-quoted" || part.kind === "single-quoted";

/** The runs of the target in one text, each a call at `location`. */
function runsIn(text: string, target: LineTarget, location: string): GraphCall[] {
  const { invocations } = findInvocations(text);
  return invocations.flatMap((invocation) =>
    invocation.words.flatMap((word, at) => {
      if (!runsTarget(invocation, at, target)) {
        return [];
      }
      const pieces = piecesOf(invocation, at + 1, { shift: 0, isEditable: false });
      const edge = appendedEdge(invocation, at);
      return [{ ...ROOT, path: "", at: word.start, location, pieces, edge }];
    }),
  );
}

const ROOT = { from: undefined, isSure: false, isEditable: false } as const;

/** The calls of one naming line: its runs, as it is, in its comment, or in its quotes. */
function lineCalls(line: string, target: LineTarget, location: string, reading: LineReading) {
  const own = runsIn(line, target, location);
  if (own.length > 0) {
    return own;
  }
  const comment = line.indexOf(COMMENT);
  const commented = comment < 0 ? [] : runsIn(line.slice(comment + 1), target, location);
  if (commented.length > 0) {
    return commented;
  }
  for (const quoted of quotedTexts(line)) {
    const calls = runsIn(quoted.text, target, location);
    if (calls.length > 0 && quoted.isListElement && reading.hasWordLists) {
      return [unreadCall(location)];
    }
    if (calls.length > 0) {
      return calls;
    }
  }
  return target.kind === "segment" ? [unreadCall(location)] : [];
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
    const location = `${reading.path}:${line}`;
    const found = lineCalls(lineText, target, location, reading);
    calls.push(...found.map((call) => ({ ...call, path: reading.path, at: start + call.at })));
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
