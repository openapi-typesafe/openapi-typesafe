/**
 * The words of a part of a make value over all its paths (make-value-choices.ts): the words that
 * lie inside it, with a blank or its end on each side, and its shapes, the texts at its ends that
 * glue to the parts around it (ADR-048, eighteenth review). Joining two parts glues the end of
 * each shape of the first to the start of each shape of the second, which spells the words that
 * a value glued across a choice gives (`-$(if $(X),it,x)`: `-it`, `-x`). The shapes of a part
 * are kept distinct, up to `MANY_SHAPES`: a value that glues more paths than that (a long run of
 * glued choices doubles them each time) is not known, which gives its reader a step, so the
 * reading stays linear in the value's length.
 */

/**
 * The ends of one path through a part: `solid`, a text with no blank, which glues on both
 * sides; or the text before its first blank and after its last (`head`, `tail`; empty at a
 * blank), with the first and last words between them (none when it has none), which a
 * `$(strip …)` makes its ends.
 */
export type Shape =
  | { readonly kind: "solid"; readonly text: string }
  | {
      readonly kind: "split";
      readonly head: string;
      readonly tail: string;
      readonly first: string | undefined;
      readonly last: string | undefined;
      /** How many words lie between the ends: 0, 1, or `MANY_INNER` for more. */
      readonly inner: number;
    };

type SplitShape = Extract<Shape, { readonly kind: "split" }>;

/** What the paths through a part of a value give; undefined shapes for a part not known. */
export interface PartWords {
  readonly words: ReadonlySet<string>;
  readonly shapes: ReadonlyMap<string, Shape> | undefined;
  /** The one text of a part with one path. */
  readonly fixed?: string;
}

/** The distinct ends of a part kept before its glued words count as too many (above). */
export const MANY_SHAPES = 32;

const BLANKS_RE = /\s+/;
const NOTHING = "";
const WORD_SEPARATOR = " ";
/** Separates the ends in a shape's key: a NUL, which no make text holds. */
const KEY_SEPARATOR = "\u0000";

const UNKNOWN: PartWords = { words: new Set(), shapes: undefined };

/** The count of inner words past which a path's count is not kept: two or more. */
const MANY_INNER = 2;

const keyOf = (shape: Shape): string =>
  shape.kind === "solid"
    ? shape.text
    : [shape.head, shape.tail, shape.first, shape.last, shape.inner].join(KEY_SEPARATOR);

const shapesOf = (shapes: readonly Shape[]): Map<string, Shape> =>
  new Map(shapes.map((shape) => [keyOf(shape), shape]));

/**
 * The shape of a text, and its inner words that no strip can make an end: the first is next to
 * a blank head and the last next to a blank tail, so a `$(strip …)` may make them the ends, and
 * they stay in the shape (`first`, `last`) until text glued to that end makes them inner.
 */
function textShape(text: string): { shape: Shape; words: string[] } {
  const pieces = text.split(BLANKS_RE);
  if (pieces.length === 1) {
    return { shape: { kind: "solid", text }, words: [] };
  }
  const inner = pieces.slice(1, -1).filter((word) => word !== NOTHING);
  const head = pieces[0] as string;
  const tail = pieces.at(-1) as string;
  const from = head === NOTHING ? 1 : 0;
  const to = tail === NOTHING ? inner.length - 1 : inner.length;
  const shape: Shape = {
    kind: "split",
    head,
    tail,
    first: inner[0],
    last: inner.at(-1),
    inner: Math.min(inner.length, MANY_INNER),
  };
  return { shape, words: inner.slice(from, Math.max(from, to)) };
}

/** The words of a text with one path. */
function fixed(text: string): PartWords {
  const { shape, words } = textShape(text);
  return { words: new Set(words), shapes: shapesOf([shape]), fixed: text };
}

/** A joined shape, and the words the join makes inner: a glued word, or a word next to a blank. */
interface JoinedShape {
  readonly shape: Shape;
  readonly words: readonly (string | undefined)[];
}

/** The first word of a shape while it is next to a blank head: no strip can take it after. */
const headWord = (shape: SplitShape): string | undefined =>
  shape.head === NOTHING ? shape.first : undefined;
const tailWord = (shape: SplitShape): string | undefined =>
  shape.tail === NOTHING ? shape.last : undefined;

/** Two split shapes: the first's head, the second's tail, and the word glued between them. */
function splitJoined(left: SplitShape, right: SplitShape): JoinedShape {
  const word = left.tail + right.head;
  const glued = word === NOTHING ? undefined : word;
  const first = left.first ?? glued ?? right.first;
  const last = right.last ?? glued ?? left.last;
  const inner = Math.min(left.inner + (glued === undefined ? 0 : 1) + right.inner, MANY_INNER);
  const shape: Shape = { kind: "split", head: left.head, tail: right.tail, first, last, inner };
  return { shape, words: [glued, tailWord(left), headWord(right)] };
}

/** One shape, then the next: their shape, and the words the join makes inner. */
function joinedShape(left: Shape, right: Shape): JoinedShape {
  if (left.kind === "solid" && right.kind === "solid") {
    return { shape: { kind: "solid", text: left.text + right.text }, words: [] };
  }
  if (left.kind === "solid" && right.kind === "split") {
    const words = left.text === NOTHING ? [] : [headWord(right)];
    return { shape: { ...right, head: left.text + right.head }, words };
  }
  if (left.kind === "split" && right.kind === "solid") {
    const words = right.text === NOTHING ? [] : [tailWord(left)];
    return { shape: { ...left, tail: left.tail + right.text }, words };
  }
  return splitJoined(left as SplitShape, right as SplitShape);
}

/** A part, then the next (above); not known where one is not, or the shapes are too many. */
function joined(left: PartWords, right: PartWords): PartWords {
  const found = joinedShapes(left, right);
  // Two parts of one path each are one path: its text, which a strip reads, is kept too.
  const isFixed =
    left.fixed !== undefined && right.fixed !== undefined && found.shapes !== undefined;
  return isFixed ? { ...found, fixed: `${left.fixed}${right.fixed}` } : found;
}

/** The words and shapes of a part, then the next. */
function joinedShapes(left: PartWords, right: PartWords): PartWords {
  if (left.shapes === undefined || right.shapes === undefined) {
    return UNKNOWN;
  }
  const words = new Set([...left.words, ...right.words]);
  const shapes = new Map<string, Shape>();
  for (const one of left.shapes.values()) {
    for (const other of right.shapes.values()) {
      const { shape, words: inner } = joinedShape(one, other);
      for (const word of inner.filter((each): each is string => each !== undefined)) {
        words.add(word);
      }
      shapes.set(keyOf(shape), shape);
      if (shapes.size > MANY_SHAPES) {
        return UNKNOWN;
      }
    }
  }
  return { words, shapes };
}

/** The paths of a choice, each of its options. */
function chosen(options: readonly PartWords[]): PartWords {
  const [only, ...others] = options;
  if (only === undefined || others.length === 0) {
    return only ?? fixed(NOTHING);
  }
  if (options.some(({ shapes }) => shapes === undefined)) {
    return UNKNOWN;
  }
  const shapes = new Map(options.flatMap(({ shapes: each }) => [...(each ?? [])]));
  const words = new Set(options.flatMap(({ words: each }) => [...each]));
  return shapes.size > MANY_SHAPES ? UNKNOWN : { words, shapes };
}

/** The ends of a stripped path: a blank end is gone, so its first or last word is the end. */
function strippedShape(shape: Shape): Shape {
  if (shape.kind === "solid") {
    return shape;
  }
  const ends = [shape.head, shape.tail].filter((end) => end !== NOTHING);
  // A path of one word, or none, is solid once its blank ends are gone.
  if (ends.length + shape.inner < MANY_INNER) {
    return { kind: "solid", text: ends[0] ?? shape.first ?? NOTHING };
  }
  const head = shape.head === NOTHING ? (shape.first as string) : shape.head;
  const tail = shape.tail === NOTHING ? (shape.last as string) : shape.tail;
  return { ...shape, head, tail };
}

/** A part as `$(strip …)` gives it: no blanks at its ends, and one blank between its words. */
export function strippedPart(part: PartWords): PartWords {
  if (part.fixed !== undefined) {
    return fixed(part.fixed.trim().split(BLANKS_RE).join(WORD_SEPARATOR));
  }
  if (part.shapes === undefined) {
    return part;
  }
  return { words: part.words, shapes: shapesOf([...part.shapes.values()].map(strippedShape)) };
}

/** Every word a part gives: those inside it and the texts at its ends; undefined if unknown. */
export function allWords({ words, shapes }: PartWords): string[] | undefined {
  if (shapes === undefined) {
    return undefined;
  }
  const all = [...shapes.values()];
  const heads = all.flatMap((shape) =>
    shape.kind === "solid" ? [shape.text] : [shape.head, headWord(shape)],
  );
  const tails = all.flatMap((shape) =>
    shape.kind === "solid" ? [] : [tailWord(shape), shape.tail],
  );
  return [...new Set([...heads, ...words, ...tails])].filter(
    (word): word is string => word !== undefined && word !== NOTHING,
  );
}

/** How the parts of a value are built and joined. */
export const partWords = { fixed, joined, chosen, unknown: UNKNOWN } as const;
