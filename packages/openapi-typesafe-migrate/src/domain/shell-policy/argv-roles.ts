import { mayBeginFlag } from "../call-graph/flag-places.js";
import { BOOLEAN_VALUES, GENERATOR_OPTIONS } from "../generator-options.js";
import type { OpenReason } from "../open-reasons.js";
import type { Span } from "../source/span.js";
import { type WordSpan, writtenSpanOf } from "../word-places.js";
import { mayGlueFlag } from "./spelled-flags.js";
import {
  isOpenInNumber,
  isOpenWord,
  knownFields,
  openPrefix,
  openReasonOf,
  type WordKnowledge,
} from "./word-knowledge.js";

/**
 * The argv rule of ADR-048 ("Fail closed"), an allow-list: each word after the generator gets
 * one role, read from left to right. An option, known or not (plain text that is no old flag
 * cannot give the new generator an old flag; the readers of flags rename or refuse old ones);
 * the value of an option that GENERATOR_OPTIONS says takes one; the spec; safe literal text;
 * or the caller's words (`"$@"`), which the readers of callers decide (shell-callers.ts). A word
 * with no role refuses the rename; no expansion syntax is named here. The word after an option
 * that GENERATOR_OPTIONS does not know is read as a free word: openapi-typesafe gives such an
 * option no value (its CLI drops unknown long flags, and declares unknown letters boolean). A
 * known boolean takes a next `true` or `false` as its value, as yargs-parser reads it. A `--`
 * is an option too, not the end of the options: `npm exec` takes it as its own, and where it
 * reaches the generator, the words after it are arguments that the old generator got as well.
 *
 * The spec is the first free word, any text. An open word (`$SPEC`, quoted or not) is the spec
 * only where it is the one free word of the argv, and not a word that gives many words by
 * definition (`"${args[@]}"`, a value the shell splits at separators the tool does not follow);
 * an open free word with another free word before or after it refuses. The residual risk,
 * named in the ADR: a value set outside the file that holds the spec and old flags.
 *
 * A word with known values is read through the fields of each combination of its values, and the
 * argv through the set of states those make, so the cost stays linear in its words.
 */

/** Where the reading of an argv is: what the next word may be, and the free words so far. */
interface RoleState {
  readonly isValueNext: boolean;
  /** Whether the last word was a boolean option, which takes a next `true` or `false`. */
  readonly isBooleanNext: boolean;
  /** The free words so far, counted up to MANY. */
  readonly freeWords: number;
  /** An open word read as the spec, which a later free word refuses. */
  readonly openSpec: OpenWord | undefined;
}

/** An open word of the argv, and why it is open. */
export interface OpenWord {
  readonly span: WordSpan;
  readonly reason: OpenReason;
  /** Whether it may be any number of words (`isOpenInNumber`). */
  readonly isAnyNumber: boolean;
}

const START: RoleState = {
  isValueNext: false,
  isBooleanNext: false,
  freeWords: 0,
  openSpec: undefined,
};
const OPTION_PREFIX = "-";
const VALUE_SEPARATOR = "=";
const MANY = 2;
/** A short option as written: a `-` and one letter (`-o`). */
const SHORT_OPTION_LENGTH = 2;
/**
 * The safe characters, an allow-list: text of these is read as itself by the shell, by the
 * generator, and by the template tools whose placeholders need other marks (`%F%`, `@F@`,
 * `{% … %}`, `$[…]`). Paths, URLs, `true` and `type` are made of them.
 */
const SAFE_TEXT_RE = /^[A-Za-z0-9._\-/+,:~]+$/;
/**
 * A URL, with the characters more that its user info and its query are made of. It starts with a
 * scheme, so it is no flag. A second `@` may be the placeholder of a template (`@FILE@`).
 */
const SAFE_URL_RE = /^[a-z][a-z0-9+.-]*:\/\/(?:[\w.\-+,:~]*@)?[\w.\-/+,:~?&=]+$/i;
/** A `_` not inside a name (`__FLAGS__`, `_F`): sed templates mark placeholders so. */
const LOOSE_UNDERSCORE_RE = /(?:^|[^A-Za-z0-9])_|_(?:[^A-Za-z0-9]|$)/;
/** The reason of a refused word the tool knows: text that is not safe. */
const NO_ROLE: OpenReason = "parameter";

/**
 * Whether a free literal is safe text, which cannot be an old flag wherever it stands: a second
 * free word, or the word after an option (yargs-parser gives an unknown option the next word
 * as its value, and an unknown option of openapi-typesafe takes none).
 */
export const isSafeText = (text: string): boolean =>
  (SAFE_TEXT_RE.test(text) || SAFE_URL_RE.test(text)) && !LOOSE_UNDERSCORE_RE.test(text);

/** Whether a field is an option: it starts with a `-` and is more than one. */
const isOptionField = (field: string): boolean =>
  field.startsWith(OPTION_PREFIX) && field !== OPTION_PREFIX;

/** Whether an option, as written (no `=`), takes the next word as its value. */
const takesValue = (option: string): boolean =>
  !option.includes(VALUE_SEPARATOR) && GENERATOR_OPTIONS.get(option) === "value";

/** Whether an option, as written (no `=`), is a boolean, which takes a next `true` or `false`. */
const isBoolean = (option: string): boolean =>
  !option.includes(VALUE_SEPARATOR) && GENERATOR_OPTIONS.get(option) === "boolean";

/** What the argv rule found in the words after the generator. */
export interface ArgvReading {
  /** The words with no role, which refuse the rename, in the order of the text. */
  readonly refused: readonly OpenWord[];
  /** An open word read as the spec, where the rule accepts one. */
  readonly openSpec: Span | undefined;
  /** The open values of options that take one (`-o "$OUT"`, `--output=$OUT`). */
  readonly openValues: readonly Span[];
}

/** The reading of one argv: the refused words and the accepted open ones, by their start. */
class ArgvReader {
  readonly refused = new Map<number, OpenWord>();
  readonly openValues = new Map<number, Span>();

  refuse(word: OpenWord): void {
    if (!this.refused.has(word.span.start)) {
      this.refused.set(word.span.start, word);
    }
  }

  /** The state after a free word: the spec, safe text, or a refusal. */
  free(state: RoleState, field: string, span: WordSpan): RoleState {
    if (state.openSpec !== undefined) {
      this.refuse(state.openSpec);
    }
    if (state.freeWords > 0 && !isSafeText(field)) {
      this.refuse({ span, reason: NO_ROLE, isAnyNumber: false });
    }
    return {
      ...state,
      freeWords: Math.min(MANY, state.freeWords + 1),
      openSpec: undefined,
    };
  }

  /** The state after a field the tool knows. */
  field(state: RoleState, field: string, span: WordSpan): RoleState {
    if (state.isValueNext) {
      return { ...state, isValueNext: false };
    }
    const after = { ...state, isBooleanNext: false };
    if (state.isBooleanNext && BOOLEAN_VALUES.has(field)) {
      return after;
    }
    if (isOptionField(field)) {
      return { ...after, isValueNext: takesValue(field), isBooleanNext: isBoolean(field) };
    }
    return this.free(after, field, span);
  }

  /** The state after a word with an open piece. */
  open(before: RoleState, knowledge: WordKnowledge, span: WordSpan): RoleState {
    const reason = openReasonOf(knowledge) ?? NO_ROLE;
    const word = { span, reason, isAnyNumber: isOpenInNumber(knowledge) };
    if (before.isValueNext) {
      this.openValues.set(span.start, span);
      return { ...before, isValueNext: false };
    }
    const state = { ...before, isBooleanNext: false };
    const prefix = openPrefix(knowledge);
    if (prefix.startsWith(OPTION_PREFIX)) {
      return this.openOption(state, prefix, word);
    }
    // A word whose literal start begins no old flag (`specs/$N.yaml`) is no flag wherever it
    // stands (call-graph/flag-places.ts): a free word like safe text.
    if (prefix !== "" && !mayBeginFlag(prefix) && !knowledge.isManyWords && isSafeText(prefix)) {
      return this.free(state, prefix, span);
    }
    if (knowledge.isManyWords || mayGlueFlag(knowledge) || state.freeWords > 0) {
      this.refuse(word);
      if (state.openSpec !== undefined) {
        this.refuse(state.openSpec);
      }
      return { ...state, freeWords: MANY, openSpec: undefined };
    }
    return { ...state, freeWords: 1, openSpec: word };
  }

  /**
   * An option with an open part: a known option's open value (`--output=$O`, or `-o$O`, where
   * the CLI reads the rest of a short option's word as its value), else refused.
   */
  openOption(state: RoleState, prefix: string, word: OpenWord): RoleState {
    const separator = prefix.indexOf(VALUE_SEPARATOR);
    const isShort = prefix.length === SHORT_OPTION_LENGTH;
    const option = separator === -1 ? (isShort ? prefix : undefined) : prefix.slice(0, separator);
    if (option !== undefined && GENERATOR_OPTIONS.get(option) === "value") {
      this.openValues.set(word.span.start, word.span);
    } else {
      this.refuse(word);
    }
    return state;
  }
}

/** A key of a state, so a set of states holds each once. */
const stateKey = (state: RoleState): string =>
  [state.isValueNext, state.isBooleanNext, state.freeWords, state.openSpec?.span.start].join();

/** The states after a word, from each state the argv may be in before it. */
function wordStates(reader: ArgvReader, states: readonly RoleState[], knowledge: WordKnowledge) {
  const span = writtenSpanOf(knowledge.word);
  if (knowledge.isCallerWords) {
    return states.map((state) => ({ ...state, isValueNext: false, isBooleanNext: false }));
  }
  const fields = isOpenWord(knowledge) ? undefined : knownFields(knowledge);
  const next =
    fields === undefined
      ? states.map((state) => reader.open(state, knowledge, span))
      : states.flatMap((state) =>
          fields.map((words) => words.reduce((at, field) => reader.field(at, field, span), state)),
        );
  return [...new Map(next.map((state) => [stateKey(state), state])).values()];
}

/** The roles of the words after the generator, by the rule above. */
export function argvReading(words: readonly WordKnowledge[]): ArgvReading {
  const reader = new ArgvReader();
  let states: readonly RoleState[] = [START];
  for (const knowledge of words) {
    states = wordStates(reader, states, knowledge);
  }
  // A spec that one reading of the argv keeps open is refused when another reading refuses it.
  const openSpecs = states.flatMap(({ openSpec }) => (openSpec === undefined ? [] : [openSpec]));
  const accepted = openSpecs.find(({ span }) => !reader.refused.has(span.start));
  const refused = [...reader.refused.values()].sort(
    (one, other) => one.span.start - other.span.start,
  );
  return {
    refused,
    openSpec: accepted?.span,
    openValues: [...reader.openValues.values()],
  };
}
