import type { JustValue } from "./just-concatenations.js";
import { expressionAt, literalsBetween } from "./just-expressions.js";
import { type ParameterWord, parameterWords, type RecipeHeader } from "./just-recipe-parameters.js";

/**
 * The recipes that a recipe's header names after its colon (`ci: build (types flags "-it")`):
 * just runs each with the values of its arguments, in the same run.
 */

/** A dependency: the recipe it names and the expression of each argument. */
export interface JustDependency {
  readonly name: string;
  readonly start: number;
  readonly arguments: readonly JustValue[];
}

const OPEN_PAREN = "(";
/** A group that its line leaves open: no call that the tool has read. */
const OPEN_GROUP_RE = /^\(.*[^)]$/s;
/** What separates the recipes before the body from those after it. */
const AFTER_BODY = "&&";
/** An operator of just between two operands of one expression. */
const JOIN_START_RE = /^[+/]/;
const JOIN_END_RE = /[+/]$/;

/** The words of a dependency's arguments, those that an operator joins as one expression. */
function argumentWords(text: string, words: readonly ParameterWord[]): ParameterWord[] {
  const joined: ParameterWord[] = [];
  for (const word of words) {
    const last = joined.at(-1);
    const isJoined =
      last !== undefined &&
      (JOIN_START_RE.test(text.slice(word.start, word.end)) ||
        JOIN_END_RE.test(text.slice(last.start, last.end)));
    if (isJoined) {
      joined[joined.length - 1] = { start: last.start, end: word.end };
    } else {
      joined.push(word);
    }
  }
  return joined;
}

/** The dependency that a word after the colon names, if it names one. */
function dependencyAt(text: string, word: ParameterWord): JustDependency[] {
  const written = text.slice(word.start, word.end);
  if (written === AFTER_BODY || OPEN_GROUP_RE.test(written)) {
    return [];
  }
  if (!written.startsWith(OPEN_PAREN)) {
    return [{ name: written, start: word.start, arguments: [] }];
  }
  const [name, ...rest] = parameterWords(text, word.start + 1, word.end - 1);
  return name === undefined
    ? []
    : [
        {
          name: text.slice(name.start, name.end),
          start: word.start,
          arguments: argumentWords(text, rest).map(({ start, end }) => ({
            ...{ start, end },
            literals: literalsBetween(text, start, end),
          })),
        },
      ];
}

/** The dependencies of a recipe (above). */
export function dependenciesOf(text: string, header: RecipeHeader): JustDependency[] {
  const start = header.end + 1;
  const { end } = expressionAt(text, start);
  return parameterWords(text, start, end).flatMap((word) => dependencyAt(text, word));
}
