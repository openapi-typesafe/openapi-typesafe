import type { FileVariables, ReachingSets, VariableProgramUse } from "./file-variables.js";
import { isSourcedAt } from "./reached-variables.js";
import type { ShellWord } from "./shell-word-parts.js";
import type { VariableProgram } from "./variable-programs.js";

/**
 * What a program word runs whose values a file the text sources gives (`. ./lib.sh` with
 * `CMD="npx openapi-typescript"`, then `$CMD a.yaml -it`), as the text's own sets of the name
 * decide it (ADR-048, sixteenth review): every value that reaches the use runs the generator, so
 * its old flags are renamed with the value, or some may run another program, or a value that
 * the tool does not see may, so a step names them. Undefined where no sourced set reaches it.
 */
export function sourcedUse(
  program: ShellWord,
  variables: FileVariables,
  reaching: ReachingSets,
  programOf: (text: string) => VariableProgram,
): VariableProgramUse | undefined {
  const reference = isSourcedAt(reaching, program) ? variables.referenceAt(program) : undefined;
  if (reference === undefined) {
    return undefined;
  }
  const programs = new Set((reference.alternatives ?? [reference.value]).map(programOf));
  const [only] = programs;
  const isOne = programs.size === 1 && reference.open === undefined && only !== undefined;
  return { written: reference.written, program: isOne ? only : "generator-or-other" };
}
