import type { Finding, Locate } from "../argument-findings.js";
import { REMOVED_OPTIONS } from "../generator-options.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenSpanOf } from "../word-places.js";
import { extraSchemaWords } from "./extra-schema-words.js";
import { refusedFlags } from "./refused-flags.js";
import type { KnowledgeSources } from "./word-knowledge.js";

/**
 * The steps at the words of a run of the generator that no rename makes right for openapi-typesafe:
 * the options it does not have, the flags it refuses and the words it reads as one schema too
 * many. They are given whether the run is renamed or keeps its name.
 */

const OPTION_VALUE = "=";

/** The option a word writes, without a value glued to it by `=`. */
const optionOf = (word: ShellWord): string => word.value.split(OPTION_VALUE)[0] ?? "";

/**
 * A step at each option of openapi-typescript 6 that openapi-typesafe removed with no new name
 * (generator-options.ts `REMOVED_OPTIONS`): the tool cannot rename it, and the new generator
 * does not read it (`-h` was a header, not help), so the step names it and what replaces it.
 */
function removedOptionSteps(argv: readonly ShellWord[], locate: Locate): Finding[] {
  return argv.flatMap((word): Finding[] => {
    const option = optionOf(word);
    const replacement = REMOVED_OPTIONS.get(option);
    if (replacement === undefined) {
      return [];
    }
    const location = locate(word.start);
    return [
      { offset: word.start, manualStep: { kind: "removed-option", location, option, replacement } },
    ];
  });
}

/** What the words of an argv are read with, and the places they are named by. */
interface StepContext extends KnowledgeSources {
  readonly locate: Locate;
}

/** A step at each word that openapi-typesafe reads as one schema too many. */
function extraSchemaSteps(argv: readonly ShellWord[], context: StepContext): Finding[] {
  return extraSchemaWords(argv, context).map(({ word, text, isOneOfSeveral, reason }) => {
    const location = context.locate(word.start);
    return {
      offset: word.start,
      // One of the words that a list gives is named by its text: the whole list is no advice.
      ...(isOneOfSeveral ? {} : { wordSpan: writtenSpanOf(word) }),
      manualStep: { kind: "extra-schema", location, word: text, reason },
    };
  });
}

/** A step at each flag that openapi-typesafe refuses. */
const refusedFlagSteps = (argv: readonly ShellWord[], context: StepContext): Finding[] =>
  refusedFlags(argv, context).map(({ word, flag, reason }) => {
    const location = context.locate(word.start);
    return { offset: word.start, manualStep: { kind: "refused-flag", location, flag, reason } };
  });

/** The steps of one argv (above). */
export const newGeneratorSteps = (argv: readonly ShellWord[], context: StepContext): Finding[] => [
  ...removedOptionSteps(argv, context.locate),
  ...refusedFlagSteps(argv, context),
  ...extraSchemaSteps(argv, context),
];
