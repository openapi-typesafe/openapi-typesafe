import {
  BOOLEAN_VALUES,
  LOCATION_OPTIONS,
  REMOVED_OPTIONS,
  TYPESAFE_OPTIONS,
} from "../generator-options.js";
import type { FlagRefusal } from "../refused-flag-step.js";
import type { ShellWord } from "../shell-word-parts.js";
import { isSafeText } from "./argv-roles.js";
import { afterOption, isOption, OPTIONS_END, type OptionEffect } from "./option-effects.js";
import {
  isListOfWords,
  isOpenWord,
  type KnowledgeSources,
  knownWord,
  wordFields,
} from "./word-knowledge.js";
import { optionsOfWord, type WrittenOption } from "./written-options.js";

/**
 * The flags that stop openapi-typesafe where openapi-typescript 7 ran. yargs-parser takes any
 * value of any flag, so 7 read `--enum=1` as false and `--no-output` as a file named `false`. The
 * CLI of openapi-typesafe checks them first (its written-flags.ts, short-flags.ts and
 * cli-arguments.ts). What each flag takes is in the one table of generator-options.ts;
 * refused-flags.test.ts runs the same words through both CLIs' rules.
 *
 * A flag at the end of the argv with no value is not reported: a caller may add the value
 * (`npm run gen -- out.ts`).
 */

const LONG_PREFIX = "--";
const NEGATION_PREFIX = "--no-";
const CHECK_OPTION = "--check";
const NO_CHECK_OPTION = "--no-check";
/** yargs-parser itself declares it, so the CLI takes any value of it. */
const VERSION_OPTION = "--version";
const FALSE = "false";

/** A flag that openapi-typesafe refuses, at its word. */
export interface RefusedFlag {
  readonly word: ShellWord;
  /** The flag as the command gets it. */
  readonly flag: string;
  readonly reason: FlagRefusal;
}

/** What a value may have beside safe text: a flag gives no word of its own that they could split. */
const INSIDE_VALUE_RE = /[ =]/g;
const SAFE_CHARACTER = ".";

/** Whether the tool can tell a value: a template may fill any other (`--enum=@ENUM@`). */
const isKnownValue = (value: string): boolean =>
  value === "" || isSafeText(value.replace(INSIDE_VALUE_RE, SAFE_CHARACTER));

/** Why openapi-typesafe refuses one option by its name and the value glued to it, if it does. */
function optionRefusal({ name, value }: WrittenOption): FlagRefusal | undefined {
  if (name.startsWith(NEGATION_PREFIX)) {
    const option = `${LONG_PREFIX}${name.slice(NEGATION_PREFIX.length)}`;
    const arity = option === VERSION_OPTION ? undefined : TYPESAFE_OPTIONS.get(option);
    if (arity === "value") {
      return { kind: "negated-value-flag", option };
    }
    return arity === "boolean" && value !== undefined
      ? { kind: "negated-with-value", option }
      : undefined;
  }
  const isBoolean = TYPESAFE_OPTIONS.get(name) === "boolean" && name !== VERSION_OPTION;
  const isRefused = value !== undefined && !BOOLEAN_VALUES.has(value) && isKnownValue(value);
  return isBoolean && isRefused ? { kind: "boolean-value", option: name } : undefined;
}

/** Why openapi-typesafe refuses a word that starts with a dash, whatever stands around it. */
function wordRefusals(text: string): FlagRefusal[] {
  const { options, beforeLetter } = optionsOfWord(text);
  const refusals = options.flatMap((option) => optionRefusal(option) ?? []);
  return beforeLetter === undefined
    ? refusals
    : [...refusals, { kind: "letter-after-value-flag", option: beforeLetter }];
}

/** A flag that names a file and still has no value. */
interface WaitingFlag {
  readonly word: ShellWord;
  readonly flag: string;
  readonly option: string;
}

/** The reading of one argv, word by word. */
class FlagReader {
  readonly #refused: RefusedFlag[] = [];
  /** The last value of each flag that names a file: refused where it is empty. */
  readonly #locations = new Map<string, RefusedFlag | undefined>();
  #takes: OptionEffect["takes"] = "none";
  #waiting: WaitingFlag | undefined;
  #check: RefusedFlag | undefined;
  #isCheckNext = false;
  #hasSchema = false;
  /** Whether a word may hold flags that the tool does not see. */
  #isOpen = false;

  /** What the argv gives (above). A `--check` needs a schema: without one, redocly.yaml has it. */
  refusedFlags(): RefusedFlag[] {
    const empty = [...this.#locations.values()].flatMap((one) => one ?? []);
    const hasNoOutput = !this.#locations.has("output") && this.#waiting === undefined;
    const isUnchecked = this.#hasSchema && hasNoOutput && !this.#isOpen;
    const check = isUnchecked && this.#check !== undefined ? [this.#check] : [];
    return [...this.#refused, ...empty, ...check];
  }

  /** A word that the option before it takes, if one does, and that is otherwise a schema. */
  list(): void {
    this.#hasSchema ||= this.#takes !== "any";
    this.#fillWaiting("given");
    this.#settle();
  }

  /** A word whose text, or number of words, the tool does not know. */
  open(): void {
    this.#isOpen ||= this.#takes !== "any";
    this.#fillWaiting("given");
    this.#settle();
  }

  /** The texts that one word may be, in no known order: each is checked by itself. */
  oneOf(word: ShellWord, texts: readonly string[]): void {
    for (const flag of new Set(texts.filter(isOption))) {
      this.#refuse(word, flag);
    }
    this.open();
  }

  text(word: ShellWord, text: string): void {
    if (text === OPTIONS_END) {
      this.#waiting = undefined;
      this.#settle();
    } else if (isOption(text)) {
      this.#option(word, text);
    } else {
      this.#value(text);
    }
  }

  #refuse(word: ShellWord, flag: string): void {
    for (const reason of wordRefusals(flag)) {
      this.#refused.push({ word, flag, reason });
    }
  }

  #settle(): void {
    this.#takes = "none";
    this.#isCheckNext = false;
  }

  #value(text: string): void {
    if (this.#takes === "any") {
      this.#fillWaiting(text);
    } else if (this.#takes === "true-or-false" && BOOLEAN_VALUES.has(text)) {
      this.#check = this.#isCheckNext && text === FALSE ? undefined : this.#check;
    } else {
      this.#hasSchema = true;
    }
    this.#settle();
  }

  #option(word: ShellWord, text: string): void {
    const { takes } = afterOption(text);
    // openapi-typesafe leaves an unknown option out, one of version 6 too: the next word is for
    // the option before.
    if (takes === "unread" || REMOVED_OPTIONS.has(text)) {
      return;
    }
    this.#fillWaiting("");
    this.#refuse(word, text);
    this.#settle();
    for (const option of optionsOfWord(text).options) {
      this.#noteOption(word, text, option);
    }
    this.#takes = takes;
  }

  #noteOption(word: ShellWord, flag: string, { name, value }: WrittenOption): void {
    if (LOCATION_OPTIONS.has(name)) {
      this.#waiting = { word, flag, option: name };
      if (value !== undefined) {
        this.#fillWaiting(value);
      }
    }
    if (name === CHECK_OPTION) {
      const reason = { kind: "check-without-output" } as const;
      this.#check = value === FALSE ? undefined : { word, flag, reason };
      this.#isCheckNext = value === undefined;
    }
    if (name === NO_CHECK_OPTION) {
      this.#check = undefined;
    }
  }

  /** Gives the flag that waits for a file its value. */
  #fillWaiting(value: string): void {
    if (this.#waiting === undefined) {
      return;
    }
    const { word, flag, option } = this.#waiting;
    const reason = { kind: "empty-location", option } as const;
    const location = LOCATION_OPTIONS.get(option) ?? option;
    this.#locations.set(location, value === "" ? { word, flag, reason } : undefined);
    this.#waiting = undefined;
  }
}

/** The flags of an argv that openapi-typesafe refuses (above), in the order of the argv. */
export function refusedFlags(argv: readonly ShellWord[], sources: KnowledgeSources): RefusedFlag[] {
  const reader = new FlagReader();
  for (const word of argv) {
    const knowledge = knownWord(word, sources);
    const isOpen = knowledge.isCallerWords || knowledge.isManyWords || isOpenWord(knowledge);
    const fields = isOpen ? undefined : wordFields(knowledge, sources.isBraceShell);
    const [texts = [], ...others] = fields ?? [];
    if (isListOfWords(word, sources)) {
      reader.list();
    } else if (fields === undefined) {
      reader.open();
    } else if (others.length > 0) {
      reader.oneOf(word, fields.flat());
    } else {
      for (const text of texts) {
        reader.text(word, text);
      }
    }
  }
  return reader.refusedFlags().sort((one, other) => one.word.start - other.word.start);
}
