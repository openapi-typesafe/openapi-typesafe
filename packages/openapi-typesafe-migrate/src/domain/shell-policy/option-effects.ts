import { REMOVED_OPTIONS, TYPESAFE_OPTIONS } from "../generator-options.js";
import { FLAG_RENAMES } from "../package-names.js";
import { optionsOfWord } from "./written-options.js";

/** What the options of the generator do with the word after them, in both generators. */

const LONG_PREFIX = "--";
/** The end of a runner's options, or of the generator's. */
export const OPTIONS_END = "--";
const NEGATION_PREFIX = "--no-";
const SHORT_PREFIX = "-";
const VALUE_SEPARATOR = "=";
const DASH = "-";
/** A group of short options (`-xo`); in another word (`-o./x.ts`) the value is a part of it. */
const SHORT_GROUP_RE = /^-[A-Za-z]+$/;

/** What an option does with the word after it. */
export interface OptionEffect {
  /**
   * The words openapi-typesafe takes as its value; it reads any other word as a schema. It leaves
   * an option it does not know (`unread`) out before it reads the argv, so the word after one
   * belongs to the option before it.
   */
  readonly takes: "any" | "true-or-false" | "none" | "unread";
  /** Why openapi-typescript 7 took the word all the same, where it did. */
  readonly lost?: "value-of-unknown-option" | "value-of-boolean-option";
}

const TAKES_VALUE: OptionEffect = { takes: "any" };
const TAKES_BOOLEAN: OptionEffect = { takes: "true-or-false" };
const TAKES_NOTHING: OptionEffect = { takes: "none" };
const LEFT_OUT: OptionEffect = { takes: "unread" };
const LEFT_OUT_WITH_VALUE: OptionEffect = { takes: "unread", lost: "value-of-unknown-option" };

/** A negative number is a value or a schema for both generators, as yargs-parser reads it. */
const NEGATIVE_NUMBER_RE = /^-(?:\d+(?:\.\d+)?|\.\d+)$/;

/** Whether a word is an option, not a value or a schema; a lone `-` is none. */
export const isOption = (text: string): boolean =>
  text.startsWith(SHORT_PREFIX) && text !== SHORT_PREFIX && !NEGATIVE_NUMBER_RE.test(text);

const effectOfArity = (option: string): OptionEffect =>
  TYPESAFE_OPTIONS.get(option) === "value" ? TAKES_VALUE : TAKES_BOOLEAN;

/** What a long option does with the next word. */
function afterLongOption(option: string): OptionEffect {
  if (option.startsWith(NEGATION_PREFIX)) {
    const name = `${LONG_PREFIX}${option.slice(NEGATION_PREFIX.length)}`;
    return TYPESAFE_OPTIONS.has(name) ? TAKES_NOTHING : LEFT_OUT;
  }
  if (!TYPESAFE_OPTIONS.has(option)) {
    return LEFT_OUT_WITH_VALUE;
  }
  const effect = effectOfArity(option);
  // openapi-typescript 7 declared its booleans in camelCase, so yargs-parser gave the kebab-case
  // spelling of a name of several words (`--export-type`) the next word.
  return effect === TAKES_BOOLEAN && option.slice(LONG_PREFIX.length).includes(DASH)
    ? { ...effect, lost: "value-of-boolean-option" }
    : effect;
}

/** What a group of short options does: openapi-typesafe reads each letter as an option. */
function afterLetters(letters: string): OptionEffect {
  // openapi-typesafe stops at a letter after `-o` or `-c` (refused-flags.ts), and the word after
  // such a group (`-ct redocly.yaml`) is the value of that letter, not a schema.
  if (optionsOfWord(`${SHORT_PREFIX}${letters}`).beforeLetter !== undefined) {
    return TAKES_VALUE;
  }
  const options = Array.from(letters, (letter) => `${SHORT_PREFIX}${letter}`);
  const last = options.at(-1) ?? "";
  if (REMOVED_OPTIONS.has(last)) {
    return TAKES_VALUE;
  }
  if (TYPESAFE_OPTIONS.has(last)) {
    return effectOfArity(last);
  }
  const known = options.findLast((option) => TYPESAFE_OPTIONS.has(option));
  return known === undefined
    ? LEFT_OUT_WITH_VALUE
    : { ...LEFT_OUT_WITH_VALUE, takes: effectOfArity(known).takes };
}

/** What an option, as written, does with the next word. */
export function afterOption(written: string): OptionEffect {
  const [name = "", value] = written.split(VALUE_SEPARATOR, 2);
  if (value !== undefined) {
    return isLeftOut(name) ? LEFT_OUT : TAKES_NOTHING;
  }
  // An old flag stopped openapi-typescript 7, so only what its new name takes counts.
  const renamed = FLAG_RENAMES.get(written);
  if (renamed !== undefined) {
    return effectOfArity(renamed);
  }
  // A removed option has a step of its own, which speaks for its value (new-generator-steps.ts).
  if (REMOVED_OPTIONS.has(written)) {
    return TAKES_VALUE;
  }
  if (written.startsWith(LONG_PREFIX)) {
    return afterLongOption(written);
  }
  return SHORT_GROUP_RE.test(written)
    ? afterLetters(written.slice(SHORT_PREFIX.length))
    : TAKES_NOTHING;
}

/** Whether openapi-typesafe leaves an option out: it knows neither its name nor its letters. */
const isLeftOut = (name: string): boolean =>
  !FLAG_RENAMES.has(name) &&
  (name.startsWith(LONG_PREFIX)
    ? afterLongOption(name).takes === "unread"
    : afterLetters(name.slice(SHORT_PREFIX.length)).takes === "unread");
