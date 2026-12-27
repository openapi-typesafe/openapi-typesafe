import { commandRoles } from "../command-roles.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { GraphCall } from "./caller-graph.js";

/**
 * The calls of a shell text whose words no command writes after the call (shell-calls.ts): the
 * use of an alias, which bash appends to the alias's value, and a `.` or `source` of a file
 * with no words, which reads the parameters of the body that sources it.
 */

/** The programs that run a file in the shell itself, with its parameters if none are given. */
export const SOURCE_PROGRAMS: ReadonlySet<string> = new Set([".", "source"]);

/** The words of the use of an alias, which bash appends to its value: all of them, as written. */
export const APPENDED_WORDS: GraphCall["pieces"][number] = {
  kind: "forward",
  slot: { kind: "from", position: 1 },
  isSplit: false,
  isOneField: false,
};

const ALIAS = "alias";
const ASSIGN = "=";

/** The names that `alias` commands of a text define. */
export function aliasNames(invocations: readonly Invocation[]): Set<string> {
  return new Set(
    invocations.flatMap(({ words }) => {
      const program = commandRoles(words).program;
      return program === undefined || words[program]?.value !== ALIAS
        ? []
        : words.slice(program + 1).map((word) => word.value.split(ASSIGN, 1)[0] as string);
    }),
  );
}

/**
 * The words a file sourced with no words of its own reads: the parameters of the body that
 * sources it (bash), after the `shift` commands before it.
 */
export const sourcedWords = (shift: number): GraphCall["pieces"][number] => ({
  kind: "forward",
  slot: { kind: "from", position: 1 + shift },
  isSplit: false,
  isOneField: false,
});

/** Whether the word at `at` is the file a `.` or `source` command runs. */
export function isSourceOf({ words }: Invocation, at: number): boolean {
  const program = commandRoles(words).program;
  return program === at - 1 && SOURCE_PROGRAMS.has(words[program]?.value ?? "");
}
