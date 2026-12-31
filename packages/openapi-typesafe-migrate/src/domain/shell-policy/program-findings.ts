import { type Finding, type Locate, programPlace } from "../argument-findings.js";
import { inlineCodeFindings } from "../command-migration.js";
import { commandRoles } from "../command-roles.js";
import type { FileVariables, VariableProgramUse } from "../file-variables.js";
import { inlineCode } from "../inline-code.js";
import { namesGeneratorProgram } from "../program-paths.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Decision } from "./decide.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import { expandedName, programPathFindings, variableUseFindings } from "./held-path-uses.js";
import { composedDecision, policyWord } from "./program-decisions.js";
import { type IsWrittenAsIs, type KeptRun, keptRun, provenFindings } from "./proven-rename.js";
import type { PathContext } from "./search-path.js";

/**
 * The findings of the program of a shell command and of the flags after it (ADR-048): the
 * policy's decision on the program word, or on what the variable it is runs, and the flags of
 * the generator, renamed with the program atomically where the argv proves it (proven-rename.ts).
 */

/** What the findings of a command are read with: places, variables, and the Source's pieces. */
export interface CommandContext {
  readonly locate: Locate;
  readonly variables: FileVariables;
  readonly isWrittenAsIs: IsWrittenAsIs;
  readonly path: PathContext;
  /** Whether the shell expands brace lists (`-{x,it}`): bash does, a POSIX `sh` does not. */
  readonly isBraceShell: boolean;
  /** Whether the word at `index` of a command is one exact slot through a copy (word-knowledge). */
  readonly readsCopiedSlot?: ((invocation: Invocation, index: number) => boolean) | undefined;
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

/** A program word, what the policy decided on it, and what its variable runs. */
interface ReadProgram {
  readonly index: number;
  readonly decision: Decision;
  readonly variable: VariableProgramUse | undefined;
}

/** The program at `index` with the words after it, and what they are read with. */
function programArgv(
  invocation: Invocation,
  read: Omit<ReadProgram, "decision">,
  context: CommandContext,
) {
  const { words } = invocation;
  const { index, variable } = read;
  const program = words[index] as ShellWord;
  const places = new Map(words.map((word, at) => [word, at]));
  const readsCopiedSlot = (word: ShellWord) =>
    context.readsCopiedSlot?.(invocation, places.get(word) ?? -1) === true;
  const { placeholderArgs } = invocation.script;
  return {
    input: { program, argv: words.slice(index + 1), place: programPlace(program, variable) },
    context: { ...context, placeholderArgs, readsCopiedSlot },
  };
}

/** What a kept command that runs the old generator needs besides its name, or undefined. */
export function keptGeneratorRun(
  invocation: Invocation,
  context: CommandContext,
): KeptRun | undefined {
  const index = commandRoles(invocation.words).program;
  const program = invocation.words[index ?? -1];
  if (index === undefined || program === undefined || !namesGeneratorProgram(program)) {
    return undefined;
  }
  const argv = programArgv(invocation, { index, variable: undefined }, context);
  return keptRun(argv.input, argv.context);
}

/** The finding of a kept program, its step with the old flags kept with it. */
function withKeptFlags(finding: Finding, flags: readonly string[]): Finding {
  const step = finding.manualStep;
  if (step === undefined || flags.length === 0) {
    return finding;
  }
  switch (step.kind) {
    case "versioned-command":
    case "old-package-file":
      return { ...finding, manualStep: { ...step, flags } };
    case "old-name-in-command":
      return { ...finding, manualStep: { ...step, keptFlags: flags } };
    default:
      return finding;
  }
}

/** The findings of a program that the policy keeps, and of the words after the generator. */
function keptProgramFindings(
  invocation: Invocation,
  read: Pick<ReadProgram, "index" | "decision">,
  context: CommandContext,
): Finding[] {
  const program = invocation.words[read.index] as ShellWord;
  const found = decisionFinding(read.decision, program, context.locate);
  const run = found.length === 0 ? undefined : keptGeneratorRun(invocation, context);
  return run === undefined
    ? found
    : [...found.map((finding) => withKeptFlags(finding, run.flags)), ...run.findings];
}

/** The findings of the program word and of its argv, with the rename proven or refused. */
function argvFindings(invocation: Invocation, read: ReadProgram, context: CommandContext) {
  const { decision, variable } = read;
  const argv = programArgv(invocation, read, context);
  const { program } = argv.input;
  const rename = decision.kind === "rename" ? decision.span : undefined;
  const found = rename === undefined ? decisionFinding(decision, program, context.locate) : [];
  // Never a rename across a hole: a step, unless the policy gave one (`pkg@${{ matrix.v }}`).
  const isHoleStep = variable?.isHoleValue === true && found.length === 0 && rename === undefined;
  const others = isHoleStep ? decisionFinding(OLD_NAME_STEP, program, context.locate) : found;
  return provenFindings({ ...argv.input, rename, others }, argv.context);
}

/** Whether a finding is a program word's own: its rename, or the step that keeps its name. */
const isNameFinding = ({ change, manualStep }: Finding): boolean =>
  change?.kind === "command-renamed" || manualStep?.kind === "old-name-in-command";

/** The findings of the program word alone: its proven rename or its step (a pasted value). */
function wordFindings(invocation: Invocation, read: ReadProgram, context: CommandContext) {
  const program = invocation.words[read.index] as ShellWord;
  return read.decision.kind === "rename"
    ? argvFindings(invocation, read, context).filter(isNameFinding)
    : decisionFinding(read.decision, program, context.locate);
}

/** The findings of the program of a command and of the flags after it, atomic. */
export function programFindings(invocation: Invocation, context: CommandContext) {
  const { locate, variables } = context;
  const { words } = invocation;
  const index = commandRoles(words).program;
  const code = inlineCode(words);
  if (index === undefined || code !== undefined) {
    return code === undefined ? [] : inlineCodeFindings(code, locate);
  }
  const program = words[index] as ShellWord;
  const decision = composedDecision(policyWord(invocation, index), variables);
  const variable = placedUse(invocation, index, variables.programAt(program));
  const read = { index, decision, variable };
  const pathProgram = {
    decision,
    variable,
    wordFindings: () => wordFindings(invocation, read, context),
  };
  const pathStep = programPathFindings(invocation, index, pathProgram, context);
  if (pathStep !== undefined) {
    return pathStep;
  }
  if (decision.kind !== "rename" && (variable === undefined || variable.program === "other")) {
    return keptProgramFindings(invocation, read, context);
  }
  const found = argvFindings(invocation, read, context);
  return variable === undefined
    ? found
    : variableUseFindings(found, expandedName(variable.written));
}
