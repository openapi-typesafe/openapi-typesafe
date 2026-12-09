import { choiceArguments, type Expansion, expansionsIn } from "./make-expansions.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * The words a make value may give, read through the calls of functions whose value is one of
 * their arguments (`$(if COND,THEN,ELSE)`, `$(or A,B)`, `$(and A,B)`, `$(strip …)`): each such
 * call is each of those arguments or nothing, glued to the text around it. Any other expansion
 * (`$(FLAGS)`, `$(call …)`) is a segment of its own, which `expand` gives the text of or not.
 *
 * The value is read as segments: a call is a choice between its arguments' segments (ADR-048,
 * seventeenth review), read once each, so a value of many calls costs its length, not the
 * product of its choices. Its words are known only where each word lies in one segment on every
 * path: where a word may glue text across a choice (`-$(if $(X),it,)`), the words it spells
 * differ by the path, so the value is not known and its reader gives a step. A value nested any
 * depth is read with an explicit stack.
 */

/** What the paths through a part of a value give. */
interface PartWords {
  /** Every word some path gives, or undefined when a part is not known. */
  readonly words: readonly string[] | undefined;
  readonly canBeEmpty: boolean;
  /** Whether some path starts, or ends, with a character other than a blank. */
  readonly mayStartGlued: boolean;
  readonly mayEndGlued: boolean;
  /** The one text of a part with one path. */
  readonly fixed?: string;
}

/** The text of a segment as make pastes it, or undefined when not known. */
export type ExpandSegment = (segment: string) => string | undefined;

const BLANK_RE = /\s/;
const BLANKS_RE = /\s+/;
const NOTHING = "";
const WORD_SEPARATOR = " ";

/** The words of some lists, each once, in the order they first come. */
const uniqueWords = (lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())];
const UNKNOWN: PartWords = {
  words: undefined,
  canBeEmpty: true,
  mayStartGlued: true,
  mayEndGlued: true,
};

/** The words of a text with one path. */
function fixedWords(text: string): PartWords {
  return {
    words: text.split(BLANKS_RE).filter((word) => word !== NOTHING),
    canBeEmpty: text === NOTHING,
    mayStartGlued: text !== NOTHING && !BLANK_RE.test(text[0] as string),
    mayEndGlued: text !== NOTHING && !BLANK_RE.test(text.at(-1) as string),
    fixed: text,
  };
}

/** A part, then the next: undefined where a word may glue across a choice. */
function joined(left: PartWords, right: PartWords): PartWords {
  if (left.fixed !== undefined && right.fixed !== undefined) {
    return fixedWords(left.fixed + right.fixed);
  }
  if (left.words === undefined || right.words === undefined) {
    return UNKNOWN;
  }
  if (left.mayEndGlued && right.mayStartGlued) {
    return UNKNOWN;
  }
  return {
    words: uniqueWords([left.words, right.words]),
    canBeEmpty: left.canBeEmpty && right.canBeEmpty,
    mayStartGlued: left.mayStartGlued || (left.canBeEmpty && right.mayStartGlued),
    mayEndGlued: right.mayEndGlued || (right.canBeEmpty && left.mayEndGlued),
  };
}

/** The paths of a choice, each of its options. */
function chosen(options: readonly PartWords[]): PartWords {
  const [only, ...others] = options;
  if (only === undefined || others.length === 0) {
    return only ?? fixedWords(NOTHING);
  }
  if (options.some(({ words }) => words === undefined)) {
    return UNKNOWN;
  }
  return {
    words: uniqueWords(options.map(({ words }) => words ?? [])),
    canBeEmpty: options.some(({ canBeEmpty }) => canBeEmpty),
    mayStartGlued: options.some(({ mayStartGlued }) => mayStartGlued),
    mayEndGlued: options.some(({ mayEndGlued }) => mayEndGlued),
  };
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
  readonly pieces: (Expansion | { readonly plain: string })[];
  result: PartWords;
  /** The choice the frame is an option of, and that choice's options so far. */
  readonly parent?: Choice;
}

/** The segments of a range: its plain texts, and its expansions between them. */
function piecesOf(text: string, closes: ReadonlyMap<number, number>, range: Expansion) {
  const pieces: Frame["pieces"] = [];
  let index = range.start;
  for (const expansion of expansionsIn(text, closes, range)) {
    pieces.push({ plain: text.slice(index, expansion.start) }, expansion);
    index = expansion.end;
  }
  pieces.push({ plain: text.slice(index, range.end) });
  return pieces.reverse();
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
  result: fixedWords(NOTHING),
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
      stack.push(...readPiece(reading, frame, piece));
    }
  }
  const { words } = root.result;
  return words === undefined ? undefined : words.join(WORD_SEPARATOR);
}

/**
 * Reads one piece of a frame: a plain text or an expansion joins the frame's words, and a choice
 * gives the frames of its options, read before the frame goes on.
 */
function readPiece(reading: Reading, frame: Frame, piece: Frame["pieces"][number]): Frame[] {
  const { text, closes, expand } = reading;
  const choice = "plain" in piece ? undefined : choiceArguments(text, piece, closes);
  if (choice === undefined) {
    const written = "plain" in piece ? piece.plain : text.slice(piece.start, piece.end);
    frame.result = joined(frame.result, segmentWords(written, expand));
    return [];
  }
  // A call that make decides gives one argument for certain; any other may give nothing.
  const options = choice.isDecided && choice.found.length > 0 ? [] : [fixedWords(NOTHING)];
  const parent: Choice = {
    frame,
    options,
    left: choice.found.length,
    isStripped: choice.isStripped,
  };
  if (parent.left === 0) {
    frame.result = joined(frame.result, choiceWords(parent));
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
    parent.frame.result = joined(parent.frame.result, choiceWords(parent));
  }
}

/** The words a finished choice gives: its options, stripped when the call strips its value. */
function choiceWords({ options, isStripped }: Choice): PartWords {
  const value = chosen(options);
  if (!isStripped) {
    return value;
  }
  // Strip drops the blanks at the ends, so a word of the value may glue to the text around.
  return value.fixed === undefined
    ? { ...value, mayStartGlued: true, mayEndGlued: true }
    : fixedWords(value.fixed.trim().split(BLANKS_RE).join(WORD_SEPARATOR));
}

/** The words of one segment as make pastes it. */
function segmentWords(segment: string, expand: ExpandSegment): PartWords {
  const text = segment === NOTHING ? NOTHING : expand(segment);
  return text === undefined ? UNKNOWN : fixedWords(text);
}
