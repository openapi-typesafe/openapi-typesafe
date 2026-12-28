import { appendAll } from "./list-append.js";
import { choiceArguments, type Expansion, expansionsIn } from "./make-expansions.js";
import { referenceCloses } from "./make-reference-closes.js";
import { allWords, type PartWords, partWords, strippedPart } from "./make-value-shapes.js";

/**
 * The words a make value may give, read through the calls of functions whose value is one of
 * their arguments (`$(if COND,THEN,ELSE)`, `$(or A,B)`, `$(and A,B)`, `$(strip …)`): each such
 * call is each of those arguments or nothing, glued to the text around it. Any other expansion
 * (`$(FLAGS)`, `$(call …)`) is a segment of its own, which `expand` gives the text of or not.
 *
 * The value is read as segments: a call is a choice between its arguments' segments (ADR-048,
 * seventeenth review), read once each, so a value of many calls costs its length, not the
 * product of its choices. Text glued to a choice spells one word per path through it
 * (`-$(if $(X),it,x)` gives `-it` and `-x`): the ends of the paths are kept as shapes
 * (make-value-shapes.ts), so those words are known (eighteenth review). A value nested any depth
 * is read with an explicit stack.
 */

/** The text of a segment as make pastes it, or undefined when not known. */
export type ExpandSegment = (segment: string) => string | undefined;

const NOTHING = "";
const WORD_SEPARATOR = " ";

/** A plain text of a value, or an expansion in it. */
type ValuePiece = Expansion | { readonly plain: string };

/** The segments of a range: its plain texts, and its expansions between them, last first. */
function piecesOf(text: string, closes: ReadonlyMap<number, number>, range: Expansion) {
  const pieces: ValuePiece[] = [];
  let index = range.start;
  for (const expansion of expansionsIn(text, closes, range)) {
    pieces.push({ plain: text.slice(index, expansion.start) }, expansion);
    index = expansion.end;
  }
  pieces.push({ plain: text.slice(index, range.end) });
  return pieces.reverse();
}

/** A choice being read: the frame it is in, its options so far, and how many are left. */
interface Choice {
  readonly frame: Frame;
  readonly options: PartWords[];
  left: number;
  /** Whether the choice is a `$(strip …)`, whose value has no blanks at its ends. */
  readonly isStripped: boolean;
}

/** A range of the value being read: its parts so far, and what it still has to read. */
interface Frame {
  readonly pieces: ValuePiece[];
  result: PartWords;
  /** The choice the frame is an option of, and that choice's options so far. */
  readonly parent?: Choice;
}

/** The text being read, with the closes of its expansions and how a segment expands. */
interface Reading {
  readonly text: string;
  readonly closes: ReadonlyMap<number, number>;
  readonly expand: ExpandSegment;
}

/** The frame of a range to read, an option of `parent` when it has one. */
const frameOf = ({ text, closes }: Reading, range: Expansion, parent?: Choice): Frame => ({
  pieces: piecesOf(text, closes, range),
  result: partWords.fixed(NOTHING),
  ...(parent === undefined ? {} : { parent }),
});

/** The words every path of `text` gives, as one text, or undefined where they are not known. */
export function valueWords(text: string, expand: ExpandSegment): string | undefined {
  const reading = { text, closes: referenceCloses(text), expand };
  const root = frameOf(reading, { start: 0, end: text.length });
  const stack: Frame[] = [root];
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const piece = frame.pieces.pop();
    if (piece === undefined) {
      stack.pop();
      finish(frame);
    } else {
      appendAll(stack, readPiece(reading, frame, piece));
    }
  }
  return allWords(root.result)?.join(WORD_SEPARATOR);
}

/**
 * Reads one piece of a frame: a plain text or an expansion joins the frame's words, and a choice
 * gives the frames of its options, read before the frame goes on.
 */
function readPiece(reading: Reading, frame: Frame, piece: ValuePiece): Frame[] {
  const { text, closes, expand } = reading;
  const choice = "plain" in piece ? undefined : choiceArguments(text, piece, closes);
  if (choice === undefined) {
    const written = "plain" in piece ? piece.plain : text.slice(piece.start, piece.end);
    frame.result = partWords.joined(frame.result, segmentWords(written, expand));
    return [];
  }
  // A call that make decides gives one argument for certain; any other may give nothing.
  const options = choice.isDecided && choice.found.length > 0 ? [] : [partWords.fixed(NOTHING)];
  const parent: Choice = {
    frame,
    options,
    left: choice.found.length,
    isStripped: choice.isStripped,
  };
  if (parent.left === 0) {
    frame.result = partWords.joined(frame.result, choiceWords(parent));
  }
  return choice.found.map((argument) => frameOf(reading, argument, parent)).reverse();
}

/** Gives a finished option to its choice; the last one joins the choice to its frame. */
function finish(frame: Frame): void {
  const { parent } = frame;
  if (parent === undefined) {
    return;
  }
  parent.options.push(frame.result);
  parent.left -= 1;
  if (parent.left === 0) {
    parent.frame.result = partWords.joined(parent.frame.result, choiceWords(parent));
  }
}

/** The words a finished choice gives: its options, stripped when the call strips its value. */
function choiceWords({ options, isStripped }: Choice): PartWords {
  // Each path is stripped on its own: one with one text keeps its words exact.
  return partWords.chosen(isStripped ? options.map(strippedPart) : options);
}

/** The words of one segment as make pastes it. */
function segmentWords(segment: string, expand: ExpandSegment): PartWords {
  const text = segment === NOTHING ? NOTHING : expand(segment);
  return text === undefined ? partWords.unknown : partWords.fixed(text);
}
