import type { FileVariables } from "../file-variables.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { type Decision, decide, mayBeGeneratorWithValues, type PolicyWord } from "./decide.js";
import { OLD_NAME_STEP } from "./decision-findings.js";

/** The word of an invocation at `index` as the policy reads it. */
export const policyWord = (invocation: Invocation, index: number): PolicyWord => ({
  script: invocation.script,
  lexed: invocation.lexed[index] as PolicyWord["lexed"],
  word: invocation.words[index] as ShellWord,
});

/**
 * The decision on a program word, with the expansions in it that the script sets to one plain
 * value filled: a word that may then be the generator gets a step. A word that expands one
 * variable as a whole is the variable rules' (`$GEN`): its value is decided where it is set.
 */
export function composedDecision(policy: PolicyWord, variables: FileVariables): Decision {
  const decision = decide(policy, "program");
  const { singleValueAt } = variables;
  if (
    decision.kind !== "ignore" ||
    singleValueAt === undefined ||
    variables.programAt(policy.word) !== undefined
  ) {
    return decision;
  }
  const { text } = policy.script;
  const expansionValue = (span: Span): string | undefined => {
    const raw = text.slice(span.start, span.end);
    return singleValueAt({ ...span, raw, value: raw });
  };
  return mayBeGeneratorWithValues(policy, expansionValue) ? OLD_NAME_STEP : decision;
}
