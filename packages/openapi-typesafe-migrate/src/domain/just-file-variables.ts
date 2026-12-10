import type { FileVariables } from "./file-variables.js";
import { stringRunsGenerator } from "./just-concatenations.js";
import { interpolationsOf } from "./just-expressions.js";
import { lastStartAt, scopedValues } from "./just-joined-values.js";
import type { ParameterDefault, RecipeHeader } from "./just-recipe-parameters.js";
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
const BLANK = " ";

/** What a justfile knows about its variables: their values, programs and exported names. */
export interface JustVariables {
  readonly values: ReadonlyMap<string, string>;
  readonly programs: ReadonlyMap<string, VariableProgram>;
  readonly exported: ReadonlySet<string>;
}

/** The text a parameter default may give its variable: the contents of its literals. */
export const defaultValue = ({ literals }: ParameterDefault): string =>
  literals.map((literal) => literal.content).join(BLANK);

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
      const value = name === undefined ? undefined : values.get(name);
      const reader = PARSED_COMMAND_READER;
      return value === undefined ? undefined : { written: word.raw, value, reader };
    },
  };
}

/**
 * The variables of each recipe's lines (twenty-fourth review): a recipe sees the values the file
 * assigns and its own parameters, never another recipe's parameter of the same name, which the
 * file-wide join gave it. Each recipe's are built once.
 */
export function recipeVariablesOf(
  assigned: ReadonlyMap<string, string>,
  headers: readonly RecipeHeader[],
  known: Omit<JustVariables, "values">,
): (offset: number) => FileVariables {
  const starts = headers.map((header) => header.start);
  const built = new Map<number, FileVariables>();
  return (offset) => {
    const index = lastStartAt(starts, offset);
    const cached = built.get(index);
    if (cached !== undefined) {
      return cached;
    }
    const own = (headers[index]?.defaults ?? []).map((found) => ({
      name: found.name,
      value: defaultValue(found),
    }));
    const variables = justfileVariables({ ...known, values: scopedValues(assigned, own) });
    built.set(index, variables);
    return variables;
  };
}
