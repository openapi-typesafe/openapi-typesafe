import { appendAll } from "./list-append.js";
import type { ShellWord } from "./shell-word-parts.js";
import {
  type EmbeddedScript,
  type PlacedCharacters,
  placedScript,
} from "./source/embedded-script.js";
import { writtenOffset } from "./word-places.js";

/**
 * The exec form of ADR-048: a list of words that no shell splits (a Dockerfile JSON array, a
 * Compose or Kubernetes list). A front-end gives such a list as a script whose text writes each
 * word with a `\` before every character a shell would read (a blank, a quote, a `$`), so the
 * lexer reads exactly those words and expands nothing in them, as the container gets them. An
 * item is no quoted string of the file, so it is never read as a quoted command line; a shell
 * program's `-c` script is read as the shell reads it. The map places each character of a word
 * where the file writes it.
 */

const QUOTE = "'";
const DOUBLE_QUOTE = '"';
const SEPARATOR = " ";
const BACKSLASH = "\\";
const LINE_FEED = "\n";
/** The characters a shell reads as they are in a word: no escape needed. */
const PLAIN_CHARACTER_RE = /[\w./:@%+,-]/;
/**
 * The words that are reserved where a command starts: a `\` before the first character keeps
 * one a plain word, as an item of an exec form is.
 */
const RESERVED_WORDS: ReadonlySet<string> = new Set([
  ..."! { } [[ ]] case coproc do done elif else esac fi for function if in".split(" "),
  ..."select then time until while".split(" "),
]);
/**
 * The width of the escapes that write one character: `\uXXXX` (JSON, YAML), `\UXXXXXXXX` and
 * `\xXX` (YAML); any other escape is a pair (`\"`, `\n`).
 */
const ESCAPE_WIDTHS: ReadonlyMap<string, number> = new Map([
  ["U", 10],
  ["u", 6],
  ["x", 4],
]);
const PAIR_WIDTH = 2;

/** The width of the escape at `at` of a raw text that writes one character of its value. */
export function escapeWidth(raw: string, at: number): number {
  if (raw[at] === BACKSLASH) {
    return ESCAPE_WIDTHS.get(raw[at + 1] ?? "") ?? PAIR_WIDTH;
  }
  // YAML writes a single quote in single quotes as two.
  return raw[at] === QUOTE && raw[at + 1] === QUOTE ? PAIR_WIDTH : 1;
}

/**
 * Where each character of a word's value is written: its raw text with the escapes of the file
 * (JSON, YAML) taken off. A character the file writes as an escape is placed at the escape and
 * ends after it, so a step names the whole escape.
 */
function valueCharacters(word: ShellWord): PlacedCharacters {
  const { raw, value } = word;
  const offsets: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (let index = 0; index < value.length; index++) {
    const place = Math.min(at, Math.max(raw.length - 1, 0));
    const width = raw[at] === value[index] ? 1 : escapeWidth(raw, at);
    const last = Math.min(at + width, raw.length) - 1;
    offsets.push(writtenOffset(word, place));
    ends.push(Math.max(writtenOffset(word, Math.max(last, place)) + 1, offsets.at(-1) as number));
    at += width;
  }
  return { text: value, offsets, ends };
}

/** Whether a word is reserved and starts with a character that no escape marks already. */
const isReservedPlain = (value: string): boolean =>
  RESERVED_WORDS.has(value) && PLAIN_CHARACTER_RE.test(value[0] as string);

/** One character as a shell reads it as it is: plain, after a `\`, or a line feed in quotes. */
function encodedCharacter(char: string): string {
  if (char === LINE_FEED) {
    return `${QUOTE}${char}${QUOTE}`;
  }
  return PLAIN_CHARACTER_RE.test(char) ? char : `${BACKSLASH}${char}`;
}

/** Characters with their places in the Source, which pieces of a script are built from. */
class PlacedBuilder {
  private readonly characters: string[] = [];
  private readonly offsets: number[] = [];
  private readonly ends: number[] = [];

  /** Appends `text`, each of its characters written by the Source from `at` to `end`. */
  write(text: string, at: number, end = at + 1): void {
    for (const char of text) {
      this.characters.push(char);
      this.offsets.push(at);
      this.ends.push(end);
    }
  }

  /** Appends the characters of another placed text. */
  append(placed: PlacedCharacters): void {
    appendAll(this.characters, placed.text);
    appendAll(this.offsets, placed.offsets);
    appendAll(this.ends, placed.ends);
  }

  build(): PlacedCharacters {
    return { text: this.characters.join(""), offsets: [...this.offsets], ends: [...this.ends] };
  }
}

/**
 * A value placed in the Source as one word that a shell reads as it is: each character plain or
 * after a `\`, at its place; `at` places an empty value.
 */
export function encodedWord(placed: PlacedCharacters, at: number): PlacedCharacters {
  const builder = new PlacedBuilder();
  if (placed.text === "") {
    builder.write(`${QUOTE}${QUOTE}`, at);
    return builder.build();
  }
  const first = placed.offsets[0] as number;
  builder.write(isReservedPlain(placed.text) ? BACKSLASH : "", first, placed.ends[0]);
  for (let index = 0; index < placed.text.length; index++) {
    const char = placed.text[index] as string;
    builder.write(encodedCharacter(char), placed.offsets[index] as number, placed.ends[index]);
  }
  return builder.build();
}

/**
 * A value that one variable fills as a whole, in double quotes (`"$FLAGS"`): the shell reads it
 * as the variable's value in one word, as an exec form gives a value that its tool fills.
 */
export function filledWord(placed: PlacedCharacters): PlacedCharacters {
  const builder = new PlacedBuilder();
  const first = placed.offsets[0] ?? 0;
  const last = placed.ends.at(-1) ?? first;
  builder.write(DOUBLE_QUOTE, first, first + 1);
  builder.append(placed);
  builder.write(DOUBLE_QUOTE, last - 1, last);
  return builder.build();
}

/** Writes one word so that the shell reads its value as it is, each character at its place. */
const writeWord = (builder: PlacedBuilder, word: ShellWord): void =>
  builder.append(encodedWord(valueCharacters(word), word.start));

/**
 * Writes a word that is shell text already (a word of a Compose command string): as the Source
 * writes it, or its raw text at its start when it is not placed there.
 */
function writeShellWord(builder: PlacedBuilder, source: string, word: ShellWord): void {
  if (source.slice(word.start, word.end) !== word.raw) {
    builder.write(word.raw, word.start, word.end);
    return;
  }
  for (let at = word.start; at < word.end; at++) {
    builder.write(source[at] as string, at);
  }
}

/**
 * The characters of an exec-form list whose words are placed in `source`: each word written so
 * that a shell reads its value as it is, or as written when `isShellWord` says it is shell text.
 */
export function execFormCharacters<Word extends ShellWord>(
  source: string,
  words: readonly Word[],
  isShellWord: (word: Word) => boolean = () => false,
): PlacedCharacters {
  const builder = new PlacedBuilder();
  words.forEach((word, index) => {
    builder.write(index > 0 ? SEPARATOR : "", word.start);
    if (isShellWord(word)) {
      writeShellWord(builder, source, word);
    } else {
      writeWord(builder, word);
    }
  });
  return builder.build();
}

/** Placed texts joined by a blank, which is placed where the next one starts. */
export function joinedCharacters(parts: readonly PlacedCharacters[]): PlacedCharacters {
  const builder = new PlacedBuilder();
  parts.forEach((part, index) => {
    builder.write(index > 0 ? SEPARATOR : "", part.offsets[0] ?? 0);
    builder.append(part);
  });
  return builder.build();
}

/** What a shell reads outside quotes as an operator, an expansion, a comment or a pattern. */
const SHELL_SPECIAL_RE = /[;|&<>()$`#*?[\]~!{}]/;
/** What a shell expands inside double quotes, which a split without a shell keeps. */
const DOUBLE_QUOTED_SPECIAL_RE = /[$`]/;

/** Where a split text is: outside quotes, or inside single or double ones. */
type SplitState = "plain" | "single" | "double";

/** The state after `char` in `state`, for a quote that opens or closes. */
function nextState(state: SplitState, char: string): SplitState {
  if (state === "plain") {
    return char === QUOTE ? "single" : char === DOUBLE_QUOTE ? "double" : "plain";
  }
  const close = state === "single" ? QUOTE : DOUBLE_QUOTE;
  return char === close ? "plain" : state;
}

/**
 * A text that a program splits into words as a shell does, with quotes and escapes but no
 * operators or expansions (a pre-commit `entry`, Python's `shlex.split`): each character that a
 * shell would read otherwise gets a `\`, so the shell reads the same words.
 */
export function splitWordsCharacters(placed: PlacedCharacters): PlacedCharacters {
  const builder = new PlacedBuilder();
  let state: SplitState = "plain";
  for (let index = 0; index < placed.text.length; index++) {
    const char = placed.text[index] as string;
    const at = placed.offsets[index] as number;
    const end = placed.ends[index] as number;
    const special = state === "plain" ? SHELL_SPECIAL_RE : DOUBLE_QUOTED_SPECIAL_RE;
    if (char === BACKSLASH && state !== "single") {
      builder.write(char, at, end);
      index++;
      builder.write(placed.text[index] ?? "", placed.offsets[index] ?? at, placed.ends[index]);
      continue;
    }
    builder.write(state !== "single" && special.test(char) ? BACKSLASH : "", at, end);
    builder.write(char, at, end);
    state = nextState(state, char);
  }
  return builder.build();
}

/** The script of an exec-form list whose words are placed in `source`, read whole. */
export const execFormScript = <Word extends ShellWord>(
  source: string,
  words: readonly Word[],
  isShellWord?: (word: Word) => boolean,
): EmbeddedScript => placedScript(source, execFormCharacters(source, words, isShellWord), "whole");

/** A value as a word that a shell reads as it is. */
function encodedText(value: string): string {
  if (value === "") {
    return `${QUOTE}${QUOTE}`;
  }
  const head = isReservedPlain(value) ? BACKSLASH : "";
  return `${head}${Array.from(value, encodedCharacter).join("")}`;
}

/** The text of an exec-form list of values, each a word that a shell reads as it is. */
export const execFormText = (values: readonly string[]): string =>
  values.map(encodedText).join(SEPARATOR);
