import { encodedWord, joinedCharacters } from "./exec-form-scripts.js";
import type { PlacedCharacters } from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * The words of a command that a file of another language holds, and the shell text they make
 * (docs/architecture/migrate-call-graph.md, "One reading of a host file"). The call graph and the
 * edits read the same text. An expansion of a name that no script sets stands for each part that
 * the language fills, so every reader takes it for a value it cannot see.
 */

/** A value of the language: a word, or words where the shell splits it. */
export const HOST_VALUE = "$" + "{__host_value}";
/**
 * Any number of words that the language puts in a list (`...flags`, `*flags`). It is an array in
 * quotes: an expansion with no quotes may also be one value, which a command may take as its file.
 */
export const HOST_WORDS = '"$' + '{__host_words[@]}"';

/**
 * A piece of a word: characters with their places, or a part the program fills. An open part and
 * an empty text (`""`) have no character, so their one offset is where the file writes them.
 */
export interface HostPart extends PlacedCharacters {
  readonly isOpen: boolean;
  /** For an open part of a string, the hole as written (`${workspaceFolder}`). */
  readonly hole?: string;
  /** Whether an open part of a list may be any number of words (`anyWords`). */
  readonly isMany?: boolean;
  /** Whether a value of a list of words is split into words, as PowerShell does with an array. */
  readonly isSplit?: boolean;
}

/** A word of a command, or a whole line of one, as the parts that the program joins. */
export type HostWord = readonly HostPart[];

/** The place of a part whose end the reader does not know: no edit is made in it. */
export const pointAt = (offset: number): Span => ({ start: offset, end: offset });

/** A part that the program fills, written at `span`. */
export const openPart = ({ start, end }: Span): HostPart => ({
  text: "",
  offsets: [start],
  ends: [end],
  isOpen: true,
});

/** An empty text, written at `span`. */
export const emptyPart = (span: Span): HostPart => ({ ...openPart(span), isOpen: false });

/** The parts of a word while a reader decodes it, character by character. */
export class PartList {
  private readonly parts: HostPart[] = [];
  private text: string[] | undefined;
  private place: Span = { start: 0, end: 0 };
  private offsets: number[] = [];
  private ends: number[] = [];

  /** Adds a character of the word, written from `start` to `end`; an empty text is one too. */
  add(character: string, start: number, end: number): void {
    if (this.text === undefined) {
      this.text = [];
      this.place = { start, end };
    }
    for (const unit of character.split("")) {
      this.text.push(unit);
      this.offsets.push(start);
      this.ends.push(end);
    }
  }

  open(span: Span, more: Pick<HostPart, "hole" | "isMany" | "isSplit"> = {}): void {
    this.close();
    this.parts.push({ ...openPart(span), ...more });
  }

  /** The parts read, in order. */
  end(): HostPart[] {
    this.close();
    return this.parts;
  }

  private close(): void {
    if (this.text !== undefined) {
      const { offsets, ends, place } = this;
      const text = this.text.join("");
      this.parts.push(text === "" ? emptyPart(place) : { text, offsets, ends, isOpen: false });
    }
    this.text = undefined;
    this.offsets = [];
    this.ends = [];
  }
}

/** Text that stands for a piece of the Source, each of its characters placed at the piece. */
export const standIn = (text: string, { start, end }: Span): PlacedCharacters => ({
  text,
  offsets: Array.from({ length: text.length }, () => start),
  ends: Array.from({ length: text.length }, () => end),
});

/** Text that the program gives and the file writes in another way; it is never edited. */
export const heldText = (text: string, span: Span): HostPart => ({
  ...standIn(text, span),
  isOpen: false,
});

/** An element of a list that may be any number of words, none too (`...flags`, `*flags`). */
export const anyWords = (span: Span): HostPart[] => [{ ...openPart(span), isMany: true }];

/**
 * A command that a program starts: words that no shell splits, or a line that a shell reads,
 * which joins the words of a list with blanks (`spawn("npx", ["a"], { shell: true })`).
 */
export interface HostCommand {
  readonly form: "line" | "words";
  readonly words: readonly HostWord[];
  /** Whether it asks if a program is there in a way of its own (`lookupCommand`). */
  readonly isLookup?: boolean;
  /** Whether the file uses nothing of its result but whether it found or did something. */
  readonly isTested?: () => boolean;
}

/** The question whether the program `name` is there, as a shell asks it. */
export function lookupCommand(name: HostWord): HostCommand {
  const place = pointAt(name[0]?.offsets[0] ?? 0);
  const asked = ["command", "-v"].map((word) => [heldText(word, place)]);
  return { form: "words", words: [...asked, name], isLookup: true };
}

/** Placed texts one after the other. */
export const placedTogether = (parts: readonly PlacedCharacters[]): PlacedCharacters => ({
  text: parts.map(({ text }) => text).join(""),
  offsets: parts.flatMap(({ offsets }) => offsets),
  ends: parts.flatMap(({ ends }) => ends),
});

/** Where the file writes a part. */
const spanOf = ({ offsets, ends }: HostPart): Span | undefined => {
  const [start] = offsets;
  const end = ends.at(-1);
  return start === undefined || end === undefined ? undefined : { start, end };
};

/** What stands for an open part: one value, in quotes where no shell splits it, or many words. */
const openText = (part: HostPart, value: string): PlacedCharacters =>
  standIn(part.isMany === true ? HOST_WORDS : value, spanOf(part) as Span);

/** The characters of a part of a word that no shell splits: as they are, or one expansion. */
const listPart = (part: HostPart): PlacedCharacters =>
  part.isOpen
    ? openText(part, part.isSplit === true ? HOST_VALUE : `"${HOST_VALUE}"`)
    : encodedWord(part, part.offsets[0] ?? 0);

const NO_CHARACTERS: PlacedCharacters = { text: "", offsets: [], ends: [] };

/** The characters of a part of a line: a shell reads the text and splits a value in it. */
function linePart(part: HostPart): PlacedCharacters {
  if (part.isOpen) {
    return openText(part, HOST_VALUE);
  }
  return part.text === "" ? NO_CHARACTERS : part;
}

/** The shell text of a command, each character placed where the file writes it. */
export function commandCharacters({ form, words }: HostCommand): PlacedCharacters {
  const written = form === "line" ? linePart : listPart;
  return joinedCharacters(words.map((word) => placedTogether(word.map(written))));
}

/** Where the file writes a command: from its first part to its last. */
export function commandSpan({ words }: HostCommand): Span {
  const spans = words.flat().flatMap((part) => spanOf(part) ?? []);
  return { start: spans[0]?.start ?? 0, end: spans.at(-1)?.end ?? 0 };
}
