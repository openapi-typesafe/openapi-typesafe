import { appendAll } from "./list-append.js";

/**
 * The `-S` string of `env` (`env -S 'bash -e' -c`, `#!/usr/bin/env -S python3 -u`), split
 * into words as env splits it, so the program it starts is seen (program-shells.ts). The rules
 * are those of GNU coreutils `env` (src/env.c `build_argv`; also FreeBSD's): blanks separate
 * words; single quotes keep their text, where only `\\` and `\'` are escapes; double quotes keep
 * blanks and read escapes; `\_` is a blank inside quotes and a separator outside them; `\c`
 * ends the string; `\f \n \r \t \v` are those characters; a `#` that starts a word starts a
 * comment to the end. `${NAME}` is the environment's value, which the tool does not know: it is
 * kept as written.
 */

const SPLIT_OPTIONS: ReadonlySet<string> = new Set(["-S", "--split-string"]);
const SPLIT_PREFIXES = ["--split-string=", "-S"] as const;
const ENV_PROGRAM = "env";
const OPTION_START = "-";
/** Options of env that take the next word as their value (GNU, BSD). */
const VALUE_OPTIONS: ReadonlySet<string> = new Set(["-u", "--unset", "-C", "--chdir", "-P"]);
const FOLDERS_RE = /^.*[/\\]/;
const BLANKS: ReadonlySet<string> = new Set([" ", "\t", "\n", "\v", "\f", "\r"]);
const BACKSLASH = "\\";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
const COMMENT = "#";
const STOP = "c";
const UNDERSCORE = "_";
const SPACE = " ";
const ESCAPES: ReadonlyMap<string, string> = new Map([
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);

/** The state of a split: the words so far, the word being read, the quote it is in. */
interface Split {
  readonly words: string[];
  word: string | undefined;
  quote: string | undefined;
  isStopped: boolean;
}

/** Ends the word being read, if any. */
function endWord(split: Split): void {
  if (split.word !== undefined) {
    split.words.push(split.word);
    split.word = undefined;
  }
}

/** Reads the escape `\char`, outside quotes or inside double quotes. */
function readEscape(split: Split, char: string): void {
  if (char === STOP) {
    split.isStopped = true;
  } else if (char === UNDERSCORE && split.quote === undefined) {
    endWord(split);
  } else {
    const value = char === UNDERSCORE ? SPACE : (ESCAPES.get(char) ?? char);
    split.word = `${split.word ?? ""}${value}`;
  }
}

/** Reads one character outside an escape; the index of the next one to read. */
function readChar(split: Split, text: string, at: number): number {
  const char = text[at] as string;
  const inSingle = split.quote === SINGLE_QUOTE;
  const next = text[at + 1];
  if (
    char === BACKSLASH &&
    next !== undefined &&
    (!inSingle || next === BACKSLASH || next === SINGLE_QUOTE)
  ) {
    if (inSingle) {
      split.word = `${split.word ?? ""}${next}`;
    } else {
      readEscape(split, next);
    }
    return at + 2;
  }
  if (split.quote === undefined && (char === SINGLE_QUOTE || char === DOUBLE_QUOTE)) {
    split.quote = char;
    split.word ??= "";
  } else if (char === split.quote) {
    split.quote = undefined;
  } else if (split.quote === undefined && BLANKS.has(char)) {
    endWord(split);
  } else if (split.quote === undefined && split.word === undefined && char === COMMENT) {
    split.isStopped = true;
  } else {
    split.word = `${split.word ?? ""}${char}`;
  }
  return at + 1;
}

/** The words of an `env -S` string. */
export function envSplitWords(text: string): string[] {
  const split: Split = { words: [], word: undefined, quote: undefined, isStopped: false };
  for (let at = 0; at < text.length && !split.isStopped; ) {
    at = readChar(split, text, at);
  }
  endWord(split);
  return split.words;
}

/** The `-S` string of an option word of env, with or without its value, else undefined. */
function splitValue(
  words: readonly string[],
  at: number,
): { text: string; width: number } | undefined {
  const word = words[at] as string;
  if (SPLIT_OPTIONS.has(word)) {
    return words[at + 1] === undefined ? undefined : { text: words[at + 1] as string, width: 2 };
  }
  const prefix = SPLIT_PREFIXES.find((each) => word.startsWith(each));
  return prefix === undefined ? undefined : { text: word.slice(prefix.length), width: 1 };
}

/**
 * The words of a program with the `-S` string of each `env` split into its words: `env -S
 * 'bash -e' -c` is `env bash -e -c`. Only the options right after `env` are read.
 */
export function withEnvSplitStrings(words: readonly string[]): string[] {
  const result: string[] = [];
  let isEnvOption = false;
  for (let at = 0; at < words.length; at++) {
    const word = words[at] as string;
    const split = isEnvOption ? splitValue(words, at) : undefined;
    if (split !== undefined) {
      // The split words are read as the words of the line: env's options among them included.
      appendAll(result, envSplitWords(split.text));
      at += split.width - 1;
      isEnvOption = false;
      continue;
    }
    result.push(word);
    isEnvOption = isEnvOptionNext(word, words[at - 1], isEnvOption);
  }
  return result;
}

/** Whether the word after `word` may still be an option of env. */
function isEnvOptionNext(word: string, before: string | undefined, isEnvOption: boolean) {
  if (word.replace(FOLDERS_RE, "") === ENV_PROGRAM) {
    return true;
  }
  const isValue = before !== undefined && VALUE_OPTIONS.has(before);
  return isEnvOption && (word.startsWith(OPTION_START) || isValue);
}
