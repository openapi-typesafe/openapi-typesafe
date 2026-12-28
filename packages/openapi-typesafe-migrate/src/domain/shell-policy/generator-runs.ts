import { commandRoles } from "../command-roles.js";
import type { FileVariables } from "../file-variables.js";
import { namesOriginalPackage } from "../package-names.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";
import { decide } from "./decide.js";
import type { GeneratorRun } from "./generator-run.js";
import { policyWord } from "./program-decisions.js";

/** The index of the generator in an invocation that runs it by name, as the policy decides. */
function generatorIndex(invocation: Invocation): number | undefined {
  const index = commandRoles(invocation.words).program;
  const isGenerator =
    index !== undefined && decide(policyWord(invocation, index), "program").kind === "rename";
  return isGenerator ? index : undefined;
}

/**
 * Whether a variable's values in the file name the generator: the tool renames it there, so the
 * words of callers it does not see may meet the new name with an old flag.
 */
function valuesNameGenerator(variables: FileVariables, word: ShellWord): boolean {
  const reference = variables.referenceAt(word);
  const values =
    reference === undefined ? [] : [reference.value, ...(reference.alternatives ?? [])];
  return values.some(namesOriginalPackage);
}

/**
 * The run of the generator in an invocation, also where its program is a variable that may run
 * it (`run() { npx $GEN "$@"; }`): the callers' words reach the generator there too. It is known
 * where every definition runs it, or where one the file writes names it. A variable whose values
 * come from the run alone (`"$PROTOC"` from the environment, `$(which x)`, `$(MAKE)`) is renamed
 * nowhere, so words the tool does not see need no step there (flag-places.ts).
 */
export const generatorRunWith =
  (variables: FileVariables) =>
  (invocation: Invocation): GeneratorRun | undefined => {
    const index = commandRoles(invocation.words).program;
    const word = invocation.words[index ?? -1];
    const use = word === undefined ? undefined : variables.programAt(word);
    if (index !== undefined && word !== undefined && use !== undefined && use.program !== "other") {
      const isKnown = use.program === "generator" || valuesNameGenerator(variables, word);
      return { program: index, isKnown };
    }
    const named = generatorIndex(invocation);
    return named === undefined ? undefined : { program: named, isKnown: true };
  };
