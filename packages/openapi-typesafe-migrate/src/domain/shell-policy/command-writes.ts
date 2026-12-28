import { appendAll } from "../list-append.js";
import { ASSIGNMENT_RE, shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { applyAttributes } from "./attributed-writes.js";
import { BUILTIN_WRITES, sourceWrites } from "./builtin-writes.js";
import { calledFunction, keptAssignments, programIndexOf } from "./command-programs.js";
import { isReferenceDeclaration } from "./open-names.js";
import { isSourceCommand } from "./source-paths.js";
import { wordWrites } from "./word-writes.js";
import {
  COMPUTED_RE,
  type CommandWrites,
  type ProgramKind,
  variablesOf,
  type WriteContext,
  Writes,
} from "./write-collector.js";

export type {
  CommandWrites,
  KnownWrites,
  ProgramKind,
  UnknownWrites,
  WriteContext,
} from "./write-collector.js";

/**
 * The variables one command writes in its shell (ADR-048, sixth and seventh reviews of stage
 * 1): one total reading, which variable-events.ts, variable-reach.ts and parameter-copies.ts all
 * ask. A command writes the names its words write as they expand (word-writes.ts), and, by what
 * it runs:
 *
 * - no program: its `NAME=value` words, and its element writes (`a[1]=x`);
 * - a builtin: what its entry in builtin-writes.ts says, one entry for each builtin of bash 5;
 * - a source the caller does not read, a builtin that a function, an alias or `enable -n` takes
 *   over (builtin-replacements.ts): any name;
 * - a program the run names (`$f`): maybe a call of any function of the text, which writes what
 *   its body writes; any name after a source or code the tool does not read, which may define
 *   any function.
 *
 * Any other command runs a program, which cannot write the shell's variables. What a command
 * runs writes after its words are expanded; a word's own write, as it expands. A name the run
 * computes (`declare "$n=x"`, `read "$n"`) is any name. An element counts as its array. A
 * function of the text is a call: what its body writes is the call's (variable-reach.ts). Last,
 * the attributes of the names (`declare -n`, `-l`, `-i`) change what each write gives
 * (attributed-writes.ts).
 */

const OPEN_PROGRAM: ProgramKind = "open";
const BUILTIN_PROGRAM: ProgramKind = "builtin";
const ASSIGN = "=";

/** The writes of a command with no program: its `NAME=value` words and its element writes. */
function assignmentWrites(words: ShellCommand, writes: Writes): void {
  appendAll(writes.sets, shellAssignments(words));
  const elements = words.filter((word) => !ASSIGNMENT_RE.test(word.raw));
  writes.end(variablesOf(elements.map((word) => word.raw.split(ASSIGN)[0] ?? "")));
}

/**
 * The writes of a program the run names (above): none where it runs only external programs, any
 * name where it may run a builtin that writes, else maybe a call of any function of the text.
 */
function computedProgramWrites(
  invocation: Invocation,
  program: number,
  context: WriteContext,
  writes: Writes,
): void {
  const kind = context.programKind?.(invocation, program) ?? OPEN_PROGRAM;
  if (kind === OPEN_PROGRAM) {
    const named = context.replacements.namedFunctions(invocation);
    writes.end(named === undefined ? undefined : []);
    writes.isAnyFunctionCalled = (named?.size ?? 0) > 0;
  } else if (kind === BUILTIN_PROGRAM) {
    writes.end(undefined);
  }
}

/** The writes of what a command runs (above), after the words' own. */
function programWrites(invocation: Invocation, context: WriteContext, writes: Writes): void {
  const { words } = invocation;
  const program = programIndexOf(words);
  if (program === undefined) {
    assignmentWrites(words, writes);
    return;
  }
  const { replacements } = context;
  const isCall = calledFunction(invocation, replacements) !== undefined;
  writes.end(keptAssignments(words, program, isCall));
  const command = { invocation, program, context, writes };
  if (COMPUTED_RE.test(words[program]?.raw ?? "")) {
    computedProgramWrites(invocation, program, context, writes);
  } else if (isSourceCommand(words)) {
    sourceWrites(command);
  } else if (replacements.isReplaced(invocation, program)) {
    // A call of a function writes what its body writes, which variable-reach.ts reads there.
    const isReadCall = isCall && !replacements.isAfterUnshown(invocation);
    writes.end(isReadCall ? [] : undefined);
  } else {
    BUILTIN_WRITES.get(words[program]?.value ?? "")?.(command);
  }
}

/** What one command writes in its shell (above). */
export function commandWrites(invocation: Invocation, context: WriteContext): CommandWrites {
  const writes = new Writes();
  // A command a variable holds (`GEN="npx …"`) runs only where `$GEN` runs: it writes nothing
  // here, and the command `$GEN` is read as a program the run names.
  if ((invocation.heldBy?.length ?? 0) > 0) {
    return writes.result();
  }
  for (const word of invocation.words) {
    writes.end(wordWrites(word.raw));
  }
  writes.isInWords = writes.isUnknown;
  programWrites(invocation, context, writes);
  applyAttributes(writes, context.attributes, isReferenceDeclaration(invocation.words));
  return writes.result();
}
