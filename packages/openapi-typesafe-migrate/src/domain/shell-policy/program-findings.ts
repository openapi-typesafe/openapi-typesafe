import { type Locate, programPlace } from "../argument-findings.js";
import { inlineCodeFindings } from "../command-migration.js";
import { commandRoles } from "../command-roles.js";
import type { FileVariables, VariableProgramUse } from "../file-variables.js";
import { inlineCode } from "../inline-code.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { atomicProgramFindings, type IsWrittenAsIs } from "./atomic-renames.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import { expandedName, programPathFindings, variableUseFindings } from "./held-path-uses.js";
import { composedDecision, policyWord } from "./program-decisions.js";
import type { PathContext } from "./search-path.js";
import { generatorArgumentFindings } from "./unknown-flag-words.js";

/**
 * The findings of the program of a shell command and of the flags after it (ADR-048): the
 * policy's decision on the program word, or on what the variable it is runs, and the flags of
 * the generator, renamed with the program atomically.
 */

/** What the findings of a command are read with: places, variables, and the Source's pieces. */
export interface CommandContext {
  readonly locate: Locate;
  readonly variables: FileVariables;
  readonly isWrittenAsIs: IsWrittenAsIs;
  readonly path: PathContext;
  /** Whether the shell expands brace lists (`-{x,it}`): bash does, a POSIX `sh` does not. */
  readonly isBraceShell: boolean;
}

/**
 * What the variable of a program word runs at its place: a hole, which an earlier layer fills,
 * puts the value into the script as code; else this shell splits it into words.
 */
function placedUse(invocation: Invocation, index: number, use: VariableProgramUse | undefined) {
  const span = invocation.lexed[index]?.span;
  const isHole =
    span !== undefined &&
    invocation.script.holes.some(({ start, end }) => start < span.end && span.start < end);
  return use?.asWords === undefined || isHole ? use : { ...use, program: use.asWords };
}

/** The findings of the program of a command and of the flags after it, atomic. */
export function programFindings(invocation: Invocation, context: CommandContext) {
  const { locate, variables, isWrittenAsIs } = context;
  const { words } = invocation;
  const index = commandRoles(words).program;
  const code = inlineCode(words);
  if (index === undefined || code !== undefined) {
    return code === undefined ? [] : inlineCodeFindings(code, locate);
  }
  const program = words[index] as ShellWord;
  const decision = composedDecision(policyWord(invocation, index), variables);
  const variable = placedUse(invocation, index, variables.programAt(program));
  const pathStep = programPathFindings(invocation, index, { decision, variable }, context);
  if (pathStep !== undefined) {
    return pathStep;
  }
  const found = decisionFinding(decision, program, locate);
  if (decision.kind !== "rename" && (variable === undefined || variable.program === "other")) {
    return found;
  }
  // Never a rename across a hole: a step, unless the policy gave one (`pkg@${{ matrix.v }}`).
  const isHoleStep = variable?.isHoleValue === true && found.length === 0;
  const holeStep = isHoleStep ? decisionFinding(OLD_NAME_STEP, program, locate) : [];
  const place = programPlace(program, variable);
  const { placeholderArgs } = invocation.script;
  const flagContext = { ...context, placeholderArgs };
  const flags = generatorArgumentFindings(words.slice(index + 1), place, locate, flagContext);
  const atomic = atomicProgramFindings([...found, ...holeStep], flags, isWrittenAsIs);
  return variable === undefined
    ? atomic
    : variableUseFindings(atomic, expandedName(variable.written));
}
