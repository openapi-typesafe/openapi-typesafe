import type { FileVariables } from "../file-variables.js";
import type { TextRange } from "../make-line-text.js";
import type { MakeLines, MakeRule } from "../make-lines.js";
import { readMakeLines } from "../make-lines.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  composeMaps,
  identityMap,
  type SourceMap,
  sourceEnd,
  sourceOffset,
  sourceSpan,
} from "../source/source-map.js";
import { evaluatedMakeText, type MakeEvaluation, uniqueRanges } from "./evaluated-text.js";
import { type MakeText, makeText } from "./make-text.js";
import { type RecipeMode, recipeScript } from "./recipe-scripts.js";

/**
 * The make front-end of ADR-048: the shell texts of a Makefile, each an EmbeddedScript with its
 * map to the joined text and its make references as holes, which the same InvocationFinder,
 * policy and data-safety rule read as every other front-end's.
 */

/** The special target that makes one shell read each whole recipe. */
const ONE_SHELL_TARGET = ".ONESHELL";

/** A shell text of a Makefile, and where it starts and ends in the joined text. */
export interface MakeScriptRead {
  readonly read: EmbeddedRead;
  readonly start: number;
  readonly end: number;
}

const NO_EVALUATION: MakeEvaluation = { read: [], expanded: [] };

/**
 * The variables of a Makefile, looked up where the Source writes a word: a make reference is
 * told from the shell's `$(…)` (written `$$(…)`) only there.
 */
export function placedVariables(variables: FileVariables, map: SourceMap): FileVariables {
  const placed = (word: ShellWord): ShellWord | undefined => {
    const span = sourceSpan(map, word);
    return span === undefined ? undefined : { ...word, start: span.start, end: span.end };
  };
  return {
    programAt: (word) => {
      const found = placed(word);
      return found === undefined ? undefined : variables.programAt(found);
    },
    referenceAt: (word) => {
      const found = placed(word);
      return found === undefined ? undefined : variables.referenceAt(found);
    },
  };
}

/** How make runs the recipes of the rules: `.ONESHELL` anywhere sets it for all. */
const recipeMode = (rules: readonly MakeRule[]): RecipeMode => ({
  isOneShell: rules.some(({ targets }) => targets.includes(ONE_SHELL_TARGET)),
});

/** The reads of the recipes of some rules of a make text, mapped by `map` to the Source. */
function rulesReads(make: MakeText, rules: readonly MakeRule[], context: ReadContext) {
  return rules
    .filter(({ recipes }) => recipes.length > 0)
    .map(({ recipes }): MakeScriptRead => {
      const script = recipeScript(make, recipes, context.mode);
      const map = composeMaps(context.map, script.map);
      const first = recipes[0] as TextRange;
      const last = recipes.at(-1) as TextRange;
      return {
        read: { script: { ...script, map }, variablesIn: context.variablesIn },
        start: sourceOffset(context.map, first.start),
        end: sourceEnd(context.map, last.end),
      };
    });
}

/** What the recipes of one make text are read with. */
interface ReadContext {
  readonly mode: RecipeMode;
  /** The map of the make text to the Source. */
  readonly map: SourceMap;
  readonly variablesIn: (map: SourceMap) => FileVariables;
}

/**
 * The recipes of the rules that eval makes: each text eval reads, as make leaves it
 * (evaluated-text.ts), is read again as Makefile lines, and the recipes of its rules are read
 * as those of the file are.
 */
function evaluatedReads(text: string, evaluation: MakeEvaluation, context: ReadContext) {
  return uniqueRanges(evaluation.read).flatMap((range) => {
    const derived = evaluatedMakeText(text, range, evaluation.expanded);
    const { rules } = readMakeLines(derived.text, { isEvaluated: true });
    return rulesReads(makeText(derived.text), rules, { ...context, map: derived.map });
  });
}

/** The recipes of the rules of a Makefile's joined text and of the rules eval makes. */
export function recipeReads(
  text: string,
  lines: Pick<MakeLines, "rules">,
  variables: FileVariables,
  evaluation: MakeEvaluation = NO_EVALUATION,
): MakeScriptRead[] {
  const context: ReadContext = {
    mode: recipeMode(lines.rules),
    map: identityMap({ start: 0, end: text.length }),
    variablesIn: (map) => placedVariables(variables, map),
  };
  return [
    ...rulesReads(makeText(text), lines.rules, context),
    ...evaluatedReads(text, evaluation, context),
  ];
}
