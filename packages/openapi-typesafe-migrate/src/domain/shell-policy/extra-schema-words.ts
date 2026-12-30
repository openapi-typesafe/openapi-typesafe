import type { ExtraSchemaReason } from "../extra-schema-step.js";
import { BOOLEAN_VALUES, REMOVED_OPTIONS, TYPESAFE_OPTIONS } from "../generator-options.js";
import { FLAG_RENAMES } from "../package-names.js";
import type { ShellWord } from "../shell-word-parts.js";
import { isSafeText } from "./argv-roles.js";
import { isOpenWord, knownFields, openPrefix, type WordKnowledge } from "./word-knowledge.js";

/**
 * The words of the generator's argv that openapi-typescript 7 left out and openapi-typesafe reads
 * as one schema too many, which stops it (`CLI_INPUT_EXTRA`). openapi-typescript 7 gave an option
 * it did not declare as a boolean the next word as its value, and read only the first schema.
 * openapi-typesafe gives an unknown option no value, so in
 * `openapi-typescript a.yaml --prettier-config .prettierrc` the last word becomes a schema.
 *
 * Only words the tool sees count: a word that may be any number of words, options among them,
 * ends the reading of the option before it and is no schema. A `--` is an option too, as in
 * argv-roles.ts: `npm exec` and yarn 1 drop the one after the generator's name, so the words after
 * it are read as options and schemas like the others.
 */

const LONG_PREFIX = "--";
/** The end of a runner's options, or of the generator's (above). */
const OPTIONS_END = "--";
const NEGATION_PREFIX = "--no-";
const SHORT_PREFIX = "-";
const VALUE_SEPARATOR = "=";
const DASH = "-";
/** A group of short options (`-xo`); in another word (`-o./x.ts`) the value is a part of it. */
const SHORT_GROUP_RE = /^-[A-Za-z]+$/;

/** What an option does with the word after it. */
interface NextWord {
  /** The words openapi-typesafe takes as its value; it reads any other word as a schema. */
  readonly takes: "any" | "true-or-false" | "none";
  /** Why openapi-typescript 7 took the word all the same, where it did. */
  readonly lost?: Exclude<ExtraSchemaReason["kind"], "second-schema">;
}

const TAKES_VALUE: NextWord = { takes: "any" };
const TAKES_BOOLEAN: NextWord = { takes: "true-or-false" };
const TAKES_NOTHING: NextWord = { takes: "none" };

/** A word that openapi-typesafe reads as a schema, and why openapi-typescript 7 did not. */
export interface ExtraSchemaWord {
  readonly word: ShellWord;
  /** The word after quote removal, or as written where a variable gives it. */
  readonly text: string;
  readonly reason: ExtraSchemaReason;
}

/** What a long option does with the next word. */
function afterLongOption(option: string): NextWord {
  if (option.startsWith(NEGATION_PREFIX)) {
    return TAKES_NOTHING;
  }
  const arity = TYPESAFE_OPTIONS.get(option);
  if (arity === undefined) {
    return { takes: "none", lost: "value-of-unknown-option" };
  }
  if (arity === "value") {
    return TAKES_VALUE;
  }
  // openapi-typescript 7 declared its booleans in camelCase, so yargs-parser gave the kebab-case
  // spelling of a name of several words (`--export-type`) the next word.
  return option.slice(LONG_PREFIX.length).includes(DASH)
    ? { takes: "true-or-false", lost: "value-of-boolean-option" }
    : TAKES_BOOLEAN;
}

/** What the last letter of a group of short options does with the next word. */
function afterLetter(letter: string): NextWord {
  if (REMOVED_OPTIONS.has(letter)) {
    return TAKES_VALUE;
  }
  const arity = TYPESAFE_OPTIONS.get(letter);
  if (arity === undefined) {
    // openapi-typesafe reads a letter it does not know as a boolean.
    return { takes: "true-or-false", lost: "value-of-unknown-option" };
  }
  return arity === "value" ? TAKES_VALUE : TAKES_BOOLEAN;
}

/** What an option, as written, does with the next word. */
function afterOption(written: string): NextWord {
  if (written.includes(VALUE_SEPARATOR)) {
    return TAKES_NOTHING;
  }
  // An old flag stopped openapi-typescript 7, so only what its new name takes counts.
  const renamed = FLAG_RENAMES.get(written);
  if (renamed !== undefined) {
    return TYPESAFE_OPTIONS.get(renamed) === "value" ? TAKES_VALUE : TAKES_BOOLEAN;
  }
  // A removed option has a step of its own, which speaks for its value (new-generator-steps.ts).
  if (REMOVED_OPTIONS.has(written)) {
    return TAKES_VALUE;
  }
  if (written.startsWith(LONG_PREFIX)) {
    return afterLongOption(written);
  }
  return SHORT_GROUP_RE.test(written)
    ? afterLetter(`${SHORT_PREFIX}${written.slice(-1)}`)
    : TAKES_NOTHING;
}

/**
 * Whether a second free word is plain text. Any other has a step that names it (argv-roles.ts:
 * `{1}`, `@FILE@`), and a lone `-` may be the start of a flag that other text ends.
 */
const isPlainSchema = (text: string): boolean => isSafeText(text) && text !== SHORT_PREFIX;

const isOption = (text: string): boolean => text.startsWith(SHORT_PREFIX) && text !== SHORT_PREFIX;

/** The reading of one argv, word by word. */
class SchemaReader {
  readonly schemas: ExtraSchemaWord[] = [];
  private option: { readonly name: string; readonly next: NextWord } | undefined;

  /** Reads a word the tool sees whole. */
  read(word: ShellWord, text: string): void {
    const before = this.option;
    this.option = undefined;
    if (text === OPTIONS_END) {
      return;
    }
    if (isOption(text)) {
      // An option never is the value of the one before it (`-o -t`).
      this.option = { name: text, next: afterOption(text) };
    } else if (before === undefined) {
      this.schemas.push({ word, text, reason: { kind: "second-schema" } });
    } else {
      this.readAfter(before.name, before.next, word, text);
    }
  }

  /** Reads one word whose text the run gives. It may hold anything, so it is no sure schema. */
  readOpen(word: ShellWord, prefix: string): void {
    const before = this.option;
    this.option = undefined;
    if (before?.next.lost === "value-of-unknown-option" && !prefix.startsWith(SHORT_PREFIX)) {
      this.readAfter(before.name, before.next, word, word.raw);
    }
  }

  /** Reads words whose number is not known: the option before them may have got its value. */
  skip(): void {
    this.option = undefined;
  }

  private readAfter(option: string, next: NextWord, word: ShellWord, text: string): void {
    const { takes, lost } = next;
    if (takes === "any" || (takes === "true-or-false" && BOOLEAN_VALUES.has(text))) {
      return;
    }
    const reason: ExtraSchemaReason =
      lost === undefined ? { kind: "second-schema" } : { kind: lost, option };
    this.schemas.push({ word, text, reason });
  }
}

/** Gives the reader the fields of one word, where the tool knows them. */
function readWord(reader: SchemaReader, knowledge: WordKnowledge): void {
  const { word } = knowledge;
  if (knowledge.isCallerWords || knowledge.isManyWords) {
    reader.skip();
    return;
  }
  if (isOpenWord(knowledge)) {
    reader.readOpen(word, openPrefix(knowledge));
    return;
  }
  const combinations = knownFields(knowledge);
  const [fields] = combinations ?? [];
  if (fields === undefined || combinations?.length !== 1) {
    reader.skip();
    return;
  }
  for (const field of fields) {
    reader.read(word, field);
  }
}

/**
 * The words of an argv that make openapi-typesafe stop where openapi-typescript 7 ran (above): the
 * values it gave to options where there are some, else the second schema. The only schema of a
 * command counts just after an option openapi-typesafe does not know: after a boolean
 * (`--root-types api.yaml`) openapi-typescript 7 missed the schema, and openapi-typesafe reads it.
 */
export function extraSchemaWords(words: readonly WordKnowledge[]): ExtraSchemaWord[] {
  const reader = new SchemaReader();
  for (const knowledge of words) {
    readWord(reader, knowledge);
  }
  const { schemas } = reader;
  const lost = schemas.filter(({ reason }) => reason.kind !== "second-schema");
  if (schemas.length <= 1) {
    return lost.filter(({ reason }) => reason.kind === "value-of-unknown-option");
  }
  return lost.length > 0
    ? lost
    : schemas
        .slice(1)
        .filter(({ text }) => isPlainSchema(text))
        .slice(0, 1);
}
