import { TYPESAFE_OPTIONS } from "../generator-options.js";
import { FLAG_RENAMES, LONG_OPTION_RENAMES } from "../package-names.js";

/**
 * The options that one word of the command line holds, as the CLI of openapi-typesafe takes it
 * apart (its short-flags.ts): one long option, or a group of short ones (`-to./a.ts` is `-t` and
 * `-o=./a.ts`).
 */

const LONG_PREFIX = "--";
const SHORT_PREFIX = "-";
const VALUE_SEPARATOR = "=";
const LETTER_RE = /^[a-z]/i;

/** One option, with the text glued to it as its value. */
export interface WrittenOption {
  readonly name: string;
  readonly value: string | undefined;
}

/** The options of a word, and the value option that a letter follows, which the CLI refuses. */
export interface OptionWord {
  readonly options: readonly WrittenOption[];
  readonly beforeLetter: string | undefined;
}

const NO_OPTIONS: OptionWord = { options: [], beforeLetter: undefined };

function longOption(text: string): WrittenOption {
  const at = text.indexOf(VALUE_SEPARATOR);
  return at === -1
    ? { name: text, value: undefined }
    : { name: text.slice(0, at), value: text.slice(at + VALUE_SEPARATOR.length) };
}

/** The options of a short group: the text from the first character that is no letter is a value. */
function shortOptions(text: string): OptionWord {
  const options: WrittenOption[] = [];
  for (let at = SHORT_PREFIX.length; at < text.length; at += 1) {
    const name = `${SHORT_PREFIX}${text.charAt(at)}`;
    const rest = text.slice(at + 1);
    if (rest !== "" && !LETTER_RE.test(rest)) {
      const value = rest.startsWith(VALUE_SEPARATOR) ? rest.slice(VALUE_SEPARATOR.length) : rest;
      return { options: [...options, { name, value }], beforeLetter: undefined };
    }
    if (rest !== "" && TYPESAFE_OPTIONS.get(name) === "value") {
      return { options, beforeLetter: name };
    }
    options.push({ name, value: undefined });
  }
  return { options, beforeLetter: undefined };
}

/**
 * The options of a word (above). An exact old flag counts as its new name; another spelling of
 * one (`-it=true`) has a step of its own (`old-flag-left`), so it gives none here.
 */
export function optionsOfWord(text: string): OptionWord {
  const renamed = FLAG_RENAMES.get(text);
  if (renamed !== undefined) {
    return { options: [{ name: renamed, value: undefined }], beforeLetter: undefined };
  }
  const long = longOption(text);
  if (FLAG_RENAMES.has(long.name) || LONG_OPTION_RENAMES.has(long.name)) {
    return NO_OPTIONS;
  }
  return text.startsWith(LONG_PREFIX)
    ? { options: [long], beforeLetter: undefined }
    : shortOptions(text);
}
