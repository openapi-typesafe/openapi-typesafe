import type { FileVariables } from "../file-variables.js";
import type { TextRange } from "../make-line-text.js";
import type { MakeLines, MakeRule } from "../make-lines.js";
import { readMakeLines } from "../make-lines.js";
import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  composeMaps,
  derivedSpan,
  identityMap,
  type SourceMap,
  sourceEnd,
  sourceOffset,
  sourceSpan,
} from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
  evaluatedMakeText,
  expansionLevels,
  type MakeEvaluation,
  uniqueRanges,
} from "./evaluated-text.js";
import { type IncludedConfig, includedConfig } from "./included-config.js";
import { type MakeText, makeText } from "./make-text.js";
import type { ValuePaster } from "./paste-choices.js";
import { withoutPastedPrefixes } from "./pasted-prefixes.js";
import { pastedScript } from "./pasted-values.js";
import { recipeLists } from "./recipe-lists.js";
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
  /** Whether the recipe is of a rule that eval makes. */
  readonly isEvaluated: boolean;
}

const NO_EVALUATION: MakeEvaluation = { read: [], expanded: [] };

/**
 * A make text and its map to the joined text: the joined text itself, or a text that eval reads.
 * `joined` is the joined text, which writes the words of a pasted value (pasted-values.ts).
 */
export interface PlacedMakeText {
  readonly text: string;
  readonly map: SourceMap;
  readonly joined: string;
}

/**
 * Where the make text writes `span` of the joined text, or undefined when it does not write it
 * as one piece there (a word of a value that a recipe of eval text pastes).
 */
function spanInMake(make: PlacedMakeText, span: Span): Span | undefined {
  const { runs } = make.map;
  const first = runs[0];
  const last = runs.at(-1);
  if (first === undefined || last === undefined || span.start < first.source) {
    return undefined;
  }
  if (span.end > last.source + (last.sourceLength ?? last.length)) {
    return undefined;
  }
  const inMake = derivedSpan(make.map, span);
  const back = sourceSpan(make.map, inMake);
  return back?.start === span.start && back.end === span.end ? inMake : undefined;
}

/**
 * The variables of a Makefile, looked up by a word as the make text writes it: a make reference
 * is told from the shell's `$(…)` (written `$$(…)`) only there, and in the text eval reads the
 * file's `$$(GEN)` is the reference `$(GEN)`. `map` maps the run that holds the word.
 */
const SHELL_USE_RE = /^\$[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A use the shell policy places itself, of no width in the Source (the `$PATH` a program finds,
 * search-path.ts), as a recipe writes it: `$$PATH`, which reads what make gives the shell.
 */
const placedShellUse = (word: ShellWord): string =>
  SHELL_USE_RE.test(word.raw) ? `$${word.raw}` : "";

export function placedVariables(
  words: MakeWordVariables,
  map: SourceMap,
  make: PlacedMakeText,
  isList: (written: string, offset: number) => boolean = () => false,
): FileVariables {
  const written = (word: ShellWord): { text: string; offset: number } | undefined => {
    const span = sourceSpan(map, word);
    if (span === undefined) {
      return undefined;
    }
    // A word of a pasted value is written by its assignment, which may be outside the make text.
    const inMake = spanInMake(make, span);
    const text =
      inMake === undefined
        ? make.joined.slice(span.start, span.end)
        : make.text.slice(inMake.start, inMake.end);
    return { text: text === "" ? placedShellUse(word) : text, offset: span.start };
  };
  return {
    programAt: (word) => {
      const found = written(word);
      return found === undefined ? undefined : words.programOf(found.text, found.offset);
    },
    referenceAt: (word) => {
      const found = written(word);
      return found === undefined ? undefined : words.referenceOf(found.text, found.offset);
    },
    givesList: (word) => {
      const found = written(word);
      return found !== undefined && isList(found.text, found.offset);
    },
  };
}

/** How make runs the recipes of the rules: `.ONESHELL` anywhere sets it for all. */
const recipeMode = (rules: readonly MakeRule[]): RecipeMode => ({
  isOneShell: rules.some(({ targets }) => targets.includes(ONE_SHELL_TARGET)),
});

/** The reads of the recipes of some rules of a make text, mapped by `map` to the Source. */
function rulesReads(make: MakeText, rules: readonly MakeRule[], context: ReadContext) {
  const lists = recipeLists(rules, context.words);
  return rules
    .filter(({ recipes }) => recipes.length > 0)
    .map((rule): MakeScriptRead => {
      const { recipes } = rule;
      const script = recipeScript(make, rule, context.mode);
      const map = composeMaps(context.map, script.map);
      const first = recipes[0] as TextRange;
      const last = recipes.at(-1) as TextRange;
      const placed = { text: make.text, map: context.map, joined: context.paster.make.text };
      const isList = (written: string, offset: number) => lists(rule, written, offset);
      const variablesIn = (runMap: SourceMap) =>
        placedVariables(context.words, runMap, placed, isList);
      return {
        read: {
          script: withoutPastedPrefixes(pastedScript(context.paster, { ...script, map }, true)),
          variablesIn,
          isReadAsConfig: context.included(rule.targets),
        },
        start: sourceOffset(context.map, first.start),
        end: sourceEnd(context.map, last.end),
        isEvaluated: context.isEvaluated,
      };
    });
}

/** What the recipes of one make text are read with. */
interface ReadContext {
  readonly mode: RecipeMode;
  /** The map of the make text to the Source. */
  readonly map: SourceMap;
  readonly words: MakeWordVariables;
  /** What pastes the values make knows into a recipe (pasted-values.ts). */
  readonly paster: ValuePaster;
  readonly isEvaluated: boolean;
  /** What the recipes of each rule write that make reads as lines (included-config.ts). */
  readonly included: IncludedConfig;
}

/**
 * The recipes of the rules that eval makes: each text eval reads, as make leaves it
 * (evaluated-text.ts), is read again as Makefile lines, and the recipes of its rules are read
 * as those of the file are.
 */
function evaluatedReads(text: string, evaluation: MakeEvaluation, context: ReadContext) {
  const levels = expansionLevels(evaluation.expanded);
  return uniqueRanges(evaluation.read).flatMap((range) => {
    const derived = evaluatedMakeText(text, range, levels);
    const { rules } = readMakeLines(derived.text, { isEvaluated: true });
    return rulesReads(makeText(derived.text), rules, {
      ...context,
      map: derived.map,
      isEvaluated: true,
    });
  });
}

/** What the recipes of a Makefile are read with besides its lines. */
export interface RecipeFiles {
  /** The texts that eval reads, and where make expands text before it. */
  readonly evaluation?: MakeEvaluation;
  /** The files the Makefile includes, as written from its folder. */
  readonly included?: ReadonlySet<string>;
}

/** The recipes of the rules of a Makefile's joined text and of the rules eval makes. */
export function recipeReads(
  text: string,
  lines: Pick<MakeLines, "rules">,
  paster: ValuePaster,
  files: RecipeFiles = {},
): MakeScriptRead[] {
  const joined = paster.make;
  const context: ReadContext = {
    mode: recipeMode(lines.rules),
    map: identityMap({ start: 0, end: text.length }),
    words: paster.words,
    paster,
    isEvaluated: false,
    included: includedConfig(files.included ?? new Set()),
  };
  return [
    ...rulesReads(joined, lines.rules, context),
    ...evaluatedReads(text, files.evaluation ?? NO_EVALUATION, context),
  ];
}
