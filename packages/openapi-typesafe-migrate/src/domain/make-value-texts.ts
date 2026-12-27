import { answerOf, type Search } from "./explicit-stack.js";
import type { MakeAlternatives } from "./make-chains.js";
import { referenceEnd, withContinuationsAsBlanks } from "./make-line-text.js";
import type { MakeAssignment } from "./make-lines.js";
import { referenceCloses } from "./make-reference-closes.js";
import { type MakeFile, makeValues } from "./make-values.js";

/**
 * The text that make expands a reference to, where the tool can know it: an `include` line is
 * expanded when make reads it, with the values that the text before it gives
 * (`include $(MK)/tools.mk` after `MK := mk`). A variable has a known text when the lines read so
 * far give it one value made of assignments only (make-values.ts), not a value from outside
 * the file (the environment, the command line, an include the tool cannot read), a branch of a
 * conditional or `$(eval …)`. A simple variable (`:=`, `::=`) expands each part where it is
 * assigned, a recursive one (`=`) where it is used. A function call (`$(dir …)`), a substitution
 * (`$(A:.c=.o)`), a computed name and make's own variables (`$(CURDIR)`) have no known text.
 */

/** The text of each variable where make reads a line, or undefined when it is not known. */
export type ValueText = (name: string) => string | undefined;

const DOLLAR = "$";
const CLOSING: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
const SIMPLE_OPERATORS: ReadonlySet<string> = new Set([":=", "::="]);
const RECURSIVE_OPERATORS: ReadonlySet<string> = new Set(["=", "?=", "+="]);
const BLANK = " ";
const LEADING_BLANKS_RE = /^[ \t]+/;
/**
 * The name of a function and the blank after it, where a reference's name starts; not `strip`,
 * whose call of a name a reader of names reads (make-value-ranges.ts).
 */
const FUNCTION_HEAD_RE = /(?!strip[ \t])[a-z]+(?:-[a-z]+)*[ \t]/y;

/** The name that the reference starting at `start` reads, and where it ends, or undefined. */
function referenceAt(text: string, start: number): { name: string; end: number } | undefined {
  const open = text[start + 1] ?? "";
  const close = CLOSING[open];
  FUNCTION_HEAD_RE.lastIndex = start + 2;
  if (close !== undefined && FUNCTION_HEAD_RE.test(text)) {
    // A function call (`$(if …)`): a name has no blank, so it names no variable, and its end
    // is not looked for (a nest of calls would be scanned once per level).
    return undefined;
  }
  const end = referenceEnd(text, start, text.length);
  if (close !== undefined && text[end - 1] !== close) {
    return undefined;
  }
  // A function call or a substitution (`$(dir x)`, `$(A:.c=.o)`) names no variable that an
  // assignment can set, so it has no text either.
  const name = close === undefined ? text.slice(start + 1, end) : text.slice(start + 2, end - 1);
  return { name, end };
}

/** A search for a text, run on an explicit stack (explicit-stack.ts). */
type TextSearch = Search<string | undefined>;

/** The text of a name, or the search that finds it. */
type NameText = (name: string) => TextSearch | string | undefined;

/** The text with its references expanded by `textOfName`, or undefined when one is not known. */
export function expandedText(text: string, textOfName: ValueText): string | undefined {
  return answerOf(expandedSearch(text, textOfName));
}

/**
 * The search of a text with its references expanded: a reference's text that is not known yet
 * is a search of its own, so a chain of references of any length does not grow the call stack.
 */
function* expandedSearch(text: string, textOfName: NameText): TextSearch {
  const parts: string[] = [];
  let index = 0;
  for (let at = text.indexOf(DOLLAR); at !== -1; at = text.indexOf(DOLLAR, index)) {
    parts.push(text.slice(index, at));
    if (text[at + 1] === DOLLAR) {
      parts.push(DOLLAR);
      index = at + 2;
      continue;
    }
    const reference = referenceAt(text, at);
    const named = reference === undefined ? undefined : textOfName(reference.name);
    const value = typeof named === "object" ? yield named : named;
    if (reference === undefined || value === undefined) {
      return undefined;
    }
    parts.push(value);
    index = reference.end;
  }
  parts.push(text.slice(index));
  return parts.join("");
}

/** A range of a text being expanded: what it gives so far, and whether make strips it. */
interface ExpandFrame {
  index: number;
  readonly end: number;
  readonly parts: string[];
  readonly isStripped: boolean;
}

const STRIP_HEAD = "strip ";
const BLANKS_RE = /\s+/;

/** The text of a finished frame, its blanks made one and none at its ends when stripped. */
const frameText = ({ parts, isStripped }: ExpandFrame): string =>
  isStripped ? parts.join("").trim().split(BLANKS_RE).join(BLANK) : parts.join("");

/**
 * The text with its references expanded by `textOfName`, and each `$(strip …)` read inside: its
 * text expanded, its blanks made one; undefined when one is not known. Each close is found once
 * for the whole text (make-reference-closes.ts) and nested calls are read on an explicit stack,
 * so a nest of any depth costs its length.
 */
export function strippedText(text: string, textOfName: ValueText): string | undefined {
  // The closes are found when a reference first needs one: a word whose first reference is a
  // call has no known text, and finding them would cost its whole length once per word.
  let found: ReadonlyMap<number, number> | undefined;
  const closes = () => {
    found ??= referenceCloses(text);
    return found;
  };
  const stack: ExpandFrame[] = [{ index: 0, end: text.length, parts: [], isStripped: false }];
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const at = text.indexOf(DOLLAR, frame.index);
    if (at === -1 || at >= frame.end) {
      frame.parts.push(text.slice(frame.index, frame.end));
      stack.pop();
      const parent = stack.at(-1);
      if (parent === undefined) {
        return frameText(frame);
      }
      parent.parts.push(frameText(frame));
      continue;
    }
    frame.parts.push(text.slice(frame.index, at));
    const inner = expandReference({ text, closes, textOfName }, frame, at);
    if (inner === undefined) {
      return undefined;
    }
    if (inner !== frame) {
      stack.push(inner);
    }
  }
  return undefined;
}

/** What a reference is expanded with: the whole text, its closes and the texts of names. */
interface ReferenceReading {
  readonly text: string;
  readonly closes: () => ReadonlyMap<number, number>;
  readonly textOfName: ValueText;
}

/**
 * Reads the reference at `at` of a frame: its text joins the frame, or a strip call gives the
 * frame of its argument; undefined when its text is not known.
 */
function expandReference(
  { text, closes, textOfName }: ReferenceReading,
  frame: ExpandFrame,
  at: number,
): ExpandFrame | undefined {
  if (text[at + 1] === DOLLAR) {
    frame.parts.push(DOLLAR);
    frame.index = at + 2;
    return frame;
  }
  if (CLOSING[text[at + 1] ?? ""] === undefined) {
    // `$X` names the one character after the `$`.
    frame.index = Math.min(at + 2, frame.end);
    return withValue(frame, textOfName(text.slice(at + 1, frame.index)));
  }
  // A call other than strip has no known text, wherever it closes.
  FUNCTION_HEAD_RE.lastIndex = at + 2;
  if (FUNCTION_HEAD_RE.test(text)) {
    return undefined;
  }
  const close = closes().get(at + 1);
  if (close === undefined || close > frame.end) {
    return undefined;
  }
  frame.index = close;
  if (text.startsWith(STRIP_HEAD, at + 2)) {
    return { index: at + 2 + STRIP_HEAD.length, end: close - 1, parts: [], isStripped: true };
  }
  return withValue(frame, textOfName(text.slice(at + 2, close - 1)));
}

/** The frame with `value` joined, or undefined when the value is not known. */
function withValue(frame: ExpandFrame, value: string | undefined): ExpandFrame | undefined {
  if (value === undefined) {
    return undefined;
  }
  frame.parts.push(value);
  return frame;
}

/** The values of a variable at one place of the text. */
type ValuesAt = (name: string) => MakeAlternatives;

/** How the values of the joined text are read: its assignments, and the values at each one. */
interface ValueReading {
  readonly text: string;
  readonly assignments: readonly MakeAssignment[];
  readonly before: (index: number) => ValuesAt;
}

/**
 * The text of the assignment at `index` as make keeps it: without the blanks before it, with the
 * blanks after it (make keeps them), and its continued lines joined by a blank.
 */
function pieceText(reading: ValueReading, index: number): string {
  const { valueStart, valueEnd } = reading.assignments[index] as MakeAssignment;
  const written = withContinuationsAsBlanks(reading.text.slice(valueStart, valueEnd));
  return written.replace(LEADING_BLANKS_RE, "");
}

/** The assignments that make the one value in `values`, or undefined for another value. */
function soleValuePieces(values: MakeAlternatives): number[] | undefined {
  const [chain, ...others] = values;
  const pieces = chain?.segments.flatMap((segment) =>
    segment.kind === "piece" ? [segment.index] : [],
  );
  return others.length === 0 && pieces?.length === chain?.segments.length ? pieces : undefined;
}

/** The texts of all `parts` joined by a blank, as `+=` appends, or undefined for one unknown. */
const joinedTexts = (parts: readonly (string | undefined)[]): string | undefined =>
  parts.every((part) => part !== undefined) ? parts.join(BLANK) : undefined;

/**
 * The text of `name` with the values `valuesAt` gives where it is used. `seen` holds the
 * recursive variables being expanded: one that references itself has no text, as make stops on
 * it. A simple variable's parts are expanded with the values before each of them, which are
 * earlier in the text, so their expansion ends. `seen` is one set per expansion, with a name
 * in it while its text is read: a chain of references is a search on an explicit stack.
 */
function* textOf(
  reading: ValueReading,
  name: string,
  valuesAt: ValuesAt,
  seen: Set<string>,
): TextSearch {
  const pieces = seen.has(name) ? undefined : soleValuePieces(valuesAt(name));
  const operator = reading.assignments[pieces?.[0] ?? -1]?.operator ?? "";
  if (pieces !== undefined && SIMPLE_OPERATORS.has(operator)) {
    const texts: (string | undefined)[] = [];
    for (const index of pieces) {
      const before = reading.before(index);
      const textOfOther = (other: string) => textOf(reading, other, before, new Set());
      texts.push(yield expandedSearch(pieceText(reading, index), textOfOther));
    }
    return joinedTexts(texts);
  }
  if (pieces === undefined || !RECURSIVE_OPERATORS.has(operator)) {
    return undefined;
  }
  const whole = pieces.map((index) => pieceText(reading, index)).join(BLANK);
  seen.add(name);
  const text = yield expandedSearch(whole, (other) => textOf(reading, other, valuesAt, seen));
  seen.delete(name);
  return text;
}

/** The names that the references of a text read, each once, in order. */
export function referencedNames(text: string): string[] {
  const names = new Set<string>();
  // `$$` reads as the name `$`, which no assignment sets.
  for (let at = text.indexOf(DOLLAR); at !== -1; ) {
    const reference = referenceAt(text, at);
    if (reference !== undefined) {
      names.add(reference.name);
    }
    at = text.indexOf(DOLLAR, reference?.end ?? at + 1);
  }
  return [...names];
}

/** The text of each variable at the end of `text`, whose values `file` gives (make-values.ts). */
export function valueTextsOf(text: string, file: MakeFile): ValueText {
  const values = makeValues(file);
  const reading: ValueReading = {
    text,
    assignments: file.assignments,
    before: (index) => (name) => values.before(index, name),
  };
  return (name) => answerOf(textOf(reading, name, values.final, new Set()));
}
