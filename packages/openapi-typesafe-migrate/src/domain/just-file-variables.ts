import type { FileVariables } from "./file-variables.js";
import { stringRunsGenerator } from "./just-concatenations.js";
import type { JustText } from "./just-expression-values.js";
import { interpolationsOf } from "./just-expressions.js";
import { lastStartAt, type NamedText, scopedValues } from "./just-joined-values.js";
import type { RecipeHeader } from "./just-recipe-parameters.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellWord } from "./shell-word-parts.js";
import type { VariableProgram } from "./variable-programs.js";

/**
 * The variables of a justfile as the shell policy reads them (justfile-migration.ts): the values
 * and programs of its assignments and recipe parameters, by the word that expands one.
 */

/**
 * A word that expands one shell variable, after the recipe prefix: an exported variable reaches
 * the shell of a recipe as an environment variable (`$FLAGS`, `${FLAGS}`).
 */
const SHELL_VARIABLE_RE = /^"?\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})"?$/;
/** An interpolation of one variable, after the recipe prefix (`@`, `-`) of the line. */
const VARIABLE_INTERPOLATION_RE = /^\{\{[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*\}\}$/;

/**
 * What a justfile knows about its variables: their values (undefined where just computes one at
 * run time), programs and exported names.
 */
export interface JustVariables {
  readonly values: ReadonlyMap<string, JustText>;
  readonly programs: ReadonlyMap<string, VariableProgram>;
  readonly exported: ReadonlySet<string>;
}

/**
 * The program of a word with interpolations that are not one variable: one whose strings may run
 * the generator (`{{ env_var_or_default("GEN", "npx openapi-typescript") }}`) may also run another.
 */
function computedProgram(written: string): VariableProgram | undefined {
  const literals = interpolationsOf(written).flatMap((interpolation) => interpolation.literals);
  return literals.some(stringRunsGenerator) ? "generator-or-other" : undefined;
}

/** The variable that a word expands: an interpolation, or an exported shell variable. */
function expandedName(written: string, exported: ReadonlySet<string>): string | undefined {
  const interpolated = VARIABLE_INTERPOLATION_RE.exec(written)?.[1];
  const match = SHELL_VARIABLE_RE.exec(written);
  const shellName = match === null ? undefined : (match[1] ?? match[2]);
  return (
    interpolated ?? (shellName !== undefined && exported.has(shellName) ? shellName : undefined)
  );
}

/** The variables of a justfile, read from its assignments and recipe parameters. */
export function justfileVariables({ values, programs, exported }: JustVariables): FileVariables {
  const nameAt = (word: ShellWord) => expandedName(word.raw, exported);
  return {
    programAt: (word) => {
      const name = nameAt(word);
      const found = name === undefined ? computedProgram(word.raw) : programs.get(name);
      return found === undefined ? undefined : { written: word.raw, program: found };
    },
    referenceAt: (word) => {
      const name = nameAt(word);
      if (name === undefined || !values.has(name)) {
        return undefined;
      }
      const value = values.get(name);
      const reader = PARSED_COMMAND_READER;
      // A value just computes at run time (round 23) may hold any text.
      return value === undefined
        ? { written: word.raw, value: "", reader, open: "substitution" }
        : { written: word.raw, value, reader };
    },
  };
}

/**
 * The variables of each recipe's lines (twenty-fourth review): a recipe sees the values the file
 * assigns and its own parameters, never another recipe's parameter of the same name, which the
 * file-wide join gave it. Each recipe's are built once.
 */
export function recipeVariablesOf(
  assigned: ReadonlyMap<string, JustText>,
  headers: readonly RecipeHeader[],
  known: Omit<JustVariables, "values">,
  ownValues: (header: RecipeHeader) => readonly NamedText[],
): (offset: number) => FileVariables {
  const starts = headers.map((header) => header.start);
  const built = new Map<number, FileVariables>();
  return (offset) => {
    const index = lastStartAt(starts, offset);
    const cached = built.get(index);
    if (cached !== undefined) {
      return cached;
    }
    const header = headers[index];
    const own = header === undefined ? [] : ownValues(header);
    const variables = justfileVariables({ ...known, values: scopedValues(assigned, own) });
    built.set(index, variables);
    return variables;
  };
}
