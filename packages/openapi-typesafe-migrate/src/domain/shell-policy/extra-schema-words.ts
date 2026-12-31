import type { ExtraSchemaReason } from "../extra-schema-step.js";
import { BOOLEAN_VALUES } from "../generator-options.js";
import type { ShellWord } from "../shell-word-parts.js";
import { isSafeText } from "./argv-roles.js";
import { afterOption, isOption, OPTIONS_END, type OptionEffect } from "./option-effects.js";
import {
  isListOfWords,
  isOpenWord,
  type KnowledgeSources,
  knownFields,
  knownWord,
  openPrefix,
  type WordKnowledge,
} from "./word-knowledge.js";
import { braceFields } from "./word-lists.js";

/**
 * The words of the generator's argv that openapi-typescript 7 left out and openapi-typesafe reads
 * as one schema too many, which stops it (`CLI_INPUT_EXTRA`). openapi-typescript 7 gave an option
 * it did not declare as a boolean the next word as its value, and read only the first schema.
 * openapi-typesafe leaves an unknown option out, so in
 * `openapi-typescript a.yaml --prettier-config .prettierrc` the last word becomes a schema, and in
 * `--enum --prettier-config false` it becomes the value of `--enum`.
 *
 * Only words the tool sees count: a word that may be any number of words, options among them,
 * ends the reading of the option before it and is no schema. A list of files (`specs/*.yaml`,
 * `$^`) counts as one schema, with a step that says it may be more. A `--` is an option too, as
 * in argv-roles.ts: `npm exec` and yarn 1 drop the one after the generator's name, so the words
 * after it are read as options and schemas like the others.
 *
 * A word with several values (a make variable that the branches of a conditional set) is read
 * once for each: the argv is read through the set of states that those make.
 */

const SHORT_PREFIX = "-";
/** The most states of one argv that are read: more take a variable of many values per word. */
const MAX_STATES = 64;

/** A word that openapi-typesafe reads as a schema, and why openapi-typescript 7 did not. */
export interface ExtraSchemaWord {
  readonly word: ShellWord;
  /** The text of the word as the command gets it, or as written where the tool does not know it. */
  readonly text: string;
  /** Whether a variable the tool knows gives the text, so the command itself does not write it. */
  readonly isValue: boolean;
  readonly reason: ExtraSchemaReason;
}

/** A word to read: with its text where the tool knows it. */
type ReadWord = Omit<ExtraSchemaWord, "reason">;

/** The words lost so far, the last one first: states share what they have in common. */
interface LostWords {
  readonly last: ExtraSchemaWord;
  readonly before: LostWords | undefined;
}

/** Where the reading of an argv is. */
interface SchemaState {
  /** What openapi-typesafe does with the next word, for the last option it knows. */
  readonly takes: OptionEffect["takes"];
  /** The option right before, where openapi-typescript 7 took the next word as its value. */
  readonly loses: ExtraSchemaReason | undefined;
  /** The schemas so far, counted up to two. */
  readonly schemas: number;
  readonly lost: LostWords | undefined;
  /** The first word after a schema that is a schema for sure, or a list that may be several. */
  readonly second: ExtraSchemaWord | undefined;
  readonly list: ExtraSchemaWord | undefined;
}

const START: SchemaState = {
  takes: "none",
  loses: undefined,
  schemas: 0,
  lost: undefined,
  second: undefined,
  list: undefined,
};
const SECOND_SCHEMA: ExtraSchemaReason = { kind: "second-schema" };
const LIST_OF_SCHEMAS: ExtraSchemaReason = { kind: "list-of-schemas" };
const SEVERAL = 2;

/**
 * Whether a second free word is plain text. Any other has a step that names it (argv-roles.ts:
 * `{1}`, `@FILE@`), and a lone `-` may be the start of a flag that other text ends.
 */
const isPlainSchema = (text: string): boolean => isSafeText(text) && text !== SHORT_PREFIX;

/** The state in which no option waits for a word. */
const settled = (state: SchemaState): SchemaState => ({
  ...state,
  takes: "none",
  loses: undefined,
});

/** The state after a word that openapi-typesafe reads as a schema. */
function afterSchema(state: SchemaState, read: ReadWord): SchemaState {
  const { loses, lost, schemas } = state;
  const next = { ...settled(state), schemas: Math.min(SEVERAL, schemas + 1) };
  if (loses !== undefined) {
    return { ...next, lost: { last: { ...read, reason: loses }, before: lost } };
  }
  const isSecond = schemas > 0 && state.second === undefined && isPlainSchema(read.text);
  return isSecond ? { ...next, second: { ...read, reason: SECOND_SCHEMA } } : next;
}

/** The state after an option: an unknown one leaves the word after it to the option before. */
function afterOptionWord(state: SchemaState, option: string): SchemaState {
  const { takes, lost } = afterOption(option);
  return {
    ...state,
    takes: takes === "unread" ? state.takes : takes,
    loses: lost === undefined ? undefined : { kind: lost, option },
  };
}

/** The state after a word whose text the tool knows. */
function afterText(state: SchemaState, read: ReadWord): SchemaState {
  const { text } = read;
  if (text === OPTIONS_END) {
    return settled(state);
  }
  if (isOption(text)) {
    return afterOptionWord(state, text);
  }
  const isTaken =
    state.takes === "any" || (state.takes === "true-or-false" && BOOLEAN_VALUES.has(text));
  return isTaken ? settled(state) : afterSchema(state, read);
}

/** The state after one word whose text the run gives. It may hold anything: no sure schema. */
function afterOpen(state: SchemaState, read: ReadWord, prefix: string): SchemaState {
  const isLost = state.loses?.kind === "value-of-unknown-option" && state.takes !== "any";
  return isLost && !prefix.startsWith(SHORT_PREFIX) ? afterSchema(state, read) : settled(state);
}

/** The state after a list of files, whose first word an option before it takes. */
function afterList(state: SchemaState, read: ReadWord): SchemaState {
  if (state.takes === "any") {
    return settled(state);
  }
  const next = afterSchema(state, read);
  const isFirst = state.loses === undefined && state.list === undefined;
  return isFirst ? { ...next, list: { ...read, reason: LIST_OF_SCHEMAS } } : next;
}

/** The words that a word of the argv gives, for each combination of its values. */
function fieldsOf(knowledge: WordKnowledge, isBraceShell: boolean) {
  const braces = isBraceShell ? braceFields(knowledge.word.raw) : [];
  if (braces.length > 0) {
    return { fields: [braces], isValue: false };
  }
  const isValue = knowledge.pieces.some(({ kind }) => kind === "values");
  return { fields: knownFields(knowledge), isValue };
}

/** The states after one word, from each state before it. */
function statesAfter(
  states: readonly SchemaState[],
  word: ShellWord,
  sources: KnowledgeSources,
): readonly SchemaState[] {
  const written: ReadWord = { word, text: word.raw, isValue: false };
  if (isListOfWords(word, sources)) {
    return states.map((state) => afterList(state, written));
  }
  const knowledge = knownWord(word, sources);
  if (knowledge.isCallerWords || knowledge.isManyWords) {
    return states.map(settled);
  }
  if (isOpenWord(knowledge)) {
    return states.map((state) => afterOpen(state, written, openPrefix(knowledge)));
  }
  const { fields, isValue } = fieldsOf(knowledge, sources.isBraceShell);
  if (fields === undefined) {
    return states.map(settled);
  }
  const after = states.flatMap((state) =>
    fields.map((texts) =>
      texts.reduce((now, text) => afterText(now, { word, text, isValue }), state),
    ),
  );
  return fields.length === 1 ? after : distinctStates(after);
}

/** The states with each kept once, up to MAX_STATES. */
function distinctStates(states: readonly SchemaState[]): SchemaState[] {
  const kept: SchemaState[] = [];
  for (const state of states) {
    if (kept.length < MAX_STATES && !kept.some((one) => isSameState(one, state))) {
      kept.push(state);
    }
  }
  return kept;
}

const STATE_KEYS = ["takes", "schemas", "lost", "second", "list"] as const;

const isSameState = (one: SchemaState, other: SchemaState): boolean =>
  STATE_KEYS.every((key) => one[key] === other[key]) &&
  one.loses?.kind === other.loses?.kind &&
  optionOf(one) === optionOf(other);

const optionOf = ({ loses }: SchemaState): string | undefined =>
  loses !== undefined && "option" in loses ? loses.option : undefined;

/** The lost words of a state, in the order of the argv. */
function lostWords({ lost }: SchemaState): ExtraSchemaWord[] {
  const found: ExtraSchemaWord[] = [];
  for (let at = lost; at !== undefined; at = at.before) {
    found.push(at.last);
  }
  return found.reverse();
}

/**
 * The words that stop openapi-typesafe at the end of one reading. The only schema of a command
 * counts just after an option openapi-typesafe does not know: after a boolean
 * (`--root-types api.yaml`) openapi-typescript 7 missed the schema, and openapi-typesafe reads it.
 */
function stoppingWords(state: SchemaState): ExtraSchemaWord[] {
  const isOnly = state.schemas < SEVERAL;
  const lost = lostWords(state).filter(
    ({ reason }) => !isOnly || reason.kind === "value-of-unknown-option",
  );
  const others = (isOnly ? [] : [state.second]).concat(state.list);
  return lost.length > 0 ? lost : others.flatMap((word) => word ?? []).slice(0, 1);
}

/**
 * The words of an argv that make openapi-typesafe stop where openapi-typescript 7 ran (above): the
 * values it gave to options where there are some, else the second schema or a list of schemas.
 */
export function extraSchemaWords(
  argv: readonly ShellWord[],
  sources: KnowledgeSources,
): ExtraSchemaWord[] {
  let states: readonly SchemaState[] = [START];
  for (const word of argv) {
    states = statesAfter(states, word, sources);
  }
  const found = new Map<string, ExtraSchemaWord>();
  for (const one of states.flatMap(stoppingWords)) {
    found.set(`${one.word.start} ${one.text}`, one);
  }
  return [...found.values()].sort((left, right) => left.word.start - right.word.start);
}
