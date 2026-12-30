import type { Finding, Locate } from "./argument-findings.js";
import { encodedWord, joinedCharacters } from "./exec-form-scripts.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import {
  type EmbeddedScript,
  type PlacedCharacters,
  placedScript,
  sliceCharacters,
} from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * The shell text of a command that a file of another language starts itself, with what stands
 * for the parts that the language fills. An expansion of a name that no script sets stands for
 * each, so the policy reads it as a value it cannot see, and a step names what the file writes.
 */

/** A value of the language: a word, or words where the shell splits it. */
export const HOST_VALUE = "$" + "{__host_value}";
const BLANKS_RE = /\s+/;
/** Any number of words that the language puts in a list (`...flags`, `*flags`). */
const HOST_WORDS = "$" + "{__host_words[@]}";

/**
 * A piece of a word: characters with their places, or a part the program fills. An open part and
 * an empty text (`""`) have no character, so their one offset is where the file writes them.
 */
export interface HostPart extends PlacedCharacters {
  readonly isOpen: boolean;
  /** Whether an open part of a list may be any number of words (`anyWords`). */
  readonly isMany?: boolean;
}

/** A word of a command, or a whole line of one, as the parts that the program joins. */
export type HostWord = readonly HostPart[];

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

  open(span: Span, isMany = false): void {
    this.close();
    this.parts.push({ ...openPart(span), isMany });
  }

  /** The parts read. */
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

/** A word that a name of the program holds, as the text it has: the name is never edited. */
export const heldWord = (text: string, span: Span): HostPart => ({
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
  /** Whether it only asks if a program is there (`lookupCommand`). */
  readonly isLookup?: boolean;
}

/** The question whether the program `name` is there, as a shell asks it. */
export function lookupCommand(name: HostWord): HostCommand {
  const [
    {
      offsets: [start = 0],
    } = openPart({ start: 0, end: 0 }),
  ] = name;
  const asked = ["command", "-v"].map((word) => [heldWord(word, { start, end: start })]);
  return { form: "words", words: [...asked, name], isLookup: true };
}

/** Text that stands for a piece of the Source, each of its characters placed at the piece. */
export const standIn = (text: string, { start, end }: Span): PlacedCharacters => ({
  text,
  offsets: Array.from(text, () => start),
  ends: Array.from(text, () => end),
});

/** Placed texts one after the other. */
export const placedTogether = (parts: readonly PlacedCharacters[]): PlacedCharacters => ({
  text: parts.map(({ text }) => text).join(""),
  offsets: parts.flatMap(({ offsets }) => offsets),
  ends: parts.flatMap(({ ends }) => ends),
});

/** A step that names a flag with a value of the language names it as the file writes it. */
function writtenFlag(finding: Finding, source: string): Finding {
  const { manualStep, wordSpan } = finding;
  const isNamed = manualStep?.kind === "old-flag-left" && manualStep.flag.includes(HOST_VALUE);
  return isNamed && wordSpan !== undefined
    ? {
        ...finding,
        manualStep: { ...manualStep, flag: source.slice(wordSpan.start, wordSpan.end) },
      }
    : finding;
}

/**
 * Whether an option of a text holds a value in single quotes (`-it'${x}'`), where the shell reads
 * the stand-in as text: the word may be an old flag that no reader sees, so nothing is changed.
 */
const hidesValue = ({ script }: EmbeddedRead): boolean =>
  script.text
    .split(BLANKS_RE)
    .some((word) => word.startsWith("-") && word.includes("'") && word.includes(HOST_VALUE));

/** The findings of the commands that a file of another language starts, placed in the file. */
export const hostFindings = (
  source: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
): Finding[] =>
  embeddedFindings(
    source,
    reads.filter((read) => !hidesValue(read)),
    locate,
  ).map((finding) => writtenFlag(finding, source));

/** The script of a placed text in which the language fills the spans of `holes`, in order. */
export function filledScript(
  source: string,
  placed: PlacedCharacters,
  holes: readonly Span[],
): EmbeddedScript {
  const parts: PlacedCharacters[] = [];
  let from = 0;
  for (const { start, end } of holes) {
    const written = { start: placed.offsets[start] ?? 0, end: placed.ends[end - 1] ?? 0 };
    parts.push(sliceCharacters(placed, from, start), standIn(HOST_VALUE, written));
    from = end;
  }
  const text = placedTogether([...parts, sliceCharacters(placed, from)]);
  return placedScript(source, text, "whole");
}

const quoted = (text: string): string => `"${text}"`;

/** Where the file writes a part. */
const spanOf = ({ offsets, ends }: HostPart): Span | undefined => {
  const [start] = offsets;
  const end = ends.at(-1);
  return start === undefined || end === undefined ? undefined : { start, end };
};

/** What stands for an open part: one value, in quotes where no shell splits it, or many words. */
const openText = (part: HostPart, value: string): PlacedCharacters =>
  standIn(part.isMany === true ? quoted(HOST_WORDS) : value, spanOf(part) as Span);

/** The characters of a part of a word that no shell splits: as they are, or one expansion. */
const listPart = (part: HostPart): PlacedCharacters =>
  part.isOpen ? openText(part, quoted(HOST_VALUE)) : encodedWord(part, part.offsets[0] ?? 0);

const NO_CHARACTERS: PlacedCharacters = { text: "", offsets: [], ends: [] };

/** The characters of a part of a line: a shell reads the text and splits a value in it. */
function linePart(part: HostPart): PlacedCharacters {
  if (part.isOpen) {
    return openText(part, HOST_VALUE);
  }
  return part.text === "" ? NO_CHARACTERS : part;
}

/** The shell text of a command that a program starts. */
export function commandScript(source: string, { form, words }: HostCommand): EmbeddedScript {
  const written = form === "line" ? linePart : listPart;
  const texts = words.map((word) => placedTogether(word.map(written)));
  return placedScript(source, joinedCharacters(texts), "whole");
}

/** Where the file writes a command: from its first part to its last. */
export function commandSpan({ words }: HostCommand): Span {
  const spans = words.flat().flatMap((part) => spanOf(part) ?? []);
  return { start: spans[0]?.start ?? 0, end: spans.at(-1)?.end ?? 0 };
}
