import { commandRoles } from "../command-roles.js";
import type { Span } from "../source/span.js";
import { findInvocations } from "./invocation-finder.js";
import { isTextArgument, takesTextArguments } from "./safe-programs.js";

/**
 * Where a shell text's commands hold text, not command places (round 21): the arguments of a
 * program that runs none of them or writes them (`grep -r openapi-typescript src`, `echo "…"`).
 * Only commands of the text itself count; a command inside a word's script keeps its places.
 */
export function textArgumentSpans(text: string): Span[] {
  return findInvocations(text).invocations.flatMap(({ script, words }) => {
    const program = commandRoles(words).program;
    if (script.text !== text || program === undefined || !takesTextArguments(words, program)) {
      return [];
    }
    return words
      .slice(program + 1)
      .filter(({ value }) => isTextArgument(value))
      .map(({ start, end }) => ({ start, end }));
  });
}
