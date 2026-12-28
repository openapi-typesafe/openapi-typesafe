import { writtenNames } from "../input-assignments.js";
import { appendAll } from "../list-append.js";
import {
  ASSIGNMENT_RE,
  DECLARATION_BUILTINS,
  type ShellAssignment,
  shellAssignments,
} from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { type BuiltinReplacements, isOpenEval } from "./builtin-replacements.js";
import { calledFunction, keptAssignments, programIndexOf } from "./command-programs.js";
import { isReferenceDeclaration } from "./open-names.js";
import { isSourceCommand } from "./source-paths.js";
import { arithmeticWrites, wordWrites } from "./word-writes.js";

/**
 * The variables one command writes in its shell (ADR-048, sixth review of stage 1): one total
 * reading, which variable-events.ts, variable-reach.ts and parameter-copies.ts all ask. A
 * command writes the names its words write as they expand (word-writes.ts), and, by what it
 * runs:
 *
 * - no program: its `NAME=value` words, and its element writes (`a[1]=x`);
 * - a declaration builtin (`export`, `readonly`, `local`, `declare`, `typeset`): its `NAME=value`
 *   operands as written, and an operand the shell unquotes into an assignment (`declare
 *   'v=-it'`, `local "a[1]=x"`); a name reference declaration ends both names;
 * - `read`, `mapfile`, `readarray`, `getopts` (and OPTARG, OPTIND), `printf -v`, `wait -p`: the
 *   names they set from their input; `let`: the names its arithmetic assigns; `unset`: the
 *   names it empties;
 * - a source the caller does not read, an eval of text the run gives, a builtin that a function,
 *   an alias or `enable -n` takes over (builtin-replacements.ts): any name;
 * - a program the run names (`$f`): maybe a call of each function of the text, which writes
 *   what its body writes; any name after a source or code the tool does not read, which may
 *   define any function.
 *
 * Any other command runs a program, which cannot write the shell's variables. What a command
 * runs writes after its words are expanded; a word's own write, as it expands. A name the run
 * computes (`declare "$n=x"`, `read "$n"`) is any name. An element counts as its array. A
 * function of the text is a call: what its body writes is the call's (variable-reach.ts).
 */

/** What a command writes, as the tool reads it: known, or any name. */
export type CommandWrites = UnknownWrites | KnownWrites;

/** A command that may write any name. */
export interface UnknownWrites {
  readonly kind: "unknown";
  /**
   * Whether a word writes it as it expands (`$(( $n = 1 ))`: the command's later words see
   * it), not what the command runs: that writes after all its words are expanded.
   */
  readonly isInWords: boolean;
}

/** What a command writes, where the tool reads it all. */
export interface KnownWrites {
  readonly kind: "known";
  /** The assignments whose values the tool reads: `NAME=value`, `export NAME=value`. */
  readonly sets: readonly ShellAssignment[];
  /** Whether the sets are of the function that runs them only (`local`). */
  readonly isLocal: boolean;
  /** The names `unset` empties. */
  readonly unsets: readonly string[];
  /** The names `local` declares with no value: empty in the function until a set. */
  readonly locals: readonly string[];
  /** The names given a value the tool does not read. */
  readonly ends: readonly string[];
  /**
   * The functions of the text it may call, each maybe: a program the run names (`$f`) may name
   * any of them, and writes what that function's body writes (variable-reach.ts).
   */
  readonly calls: readonly string[];
}

/**
 * What a program the run names (`$f`) may run, by the values its name is given: only external
 * programs (`external`), a builtin that writes variables (`builtin`), or anything (`open`).
 */
export type ProgramKind = "external" | "builtin" | "open";

/** What the reading of a command's writes needs to know of its text. */
export interface WriteContext {
  readonly replacements: BuiltinReplacements;
  /** Whether the caller reads what a source command sources (sourced-scripts.ts). */
  readonly isReadSource: (invocation: Invocation) => boolean;
  /** What a program the run names may run (computed-programs.ts); open where not given. */
  readonly programKind?: (invocation: Invocation, program: number) => ProgramKind;
}

const OPEN_PROGRAM: ProgramKind = "open";
const BUILTIN_PROGRAM: ProgramKind = "builtin";
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
const OPTION_RE = /^[-+]/;
const COMPUTED_RE = /[$`]/;
const ASSIGN = "=";
const SUBSCRIPT_OPEN = "[";
const UNSET = "unset";
const LOCAL = "local";
const PRINTF = "printf";
const LET = "let";
const GETOPTS = "getopts";
const GETOPTS_NAMES = ["OPTARG", "OPTIND"];
const PRINTF_NAME_OPTION = "-v";
const LOCAL_BUILTINS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);
const GLOBAL_OPTION_RE = /^-[A-Za-z]*g/;
/** `export -f`, `declare -f`: the operands are functions, not variables. */
const FUNCTION_OPTION_RE = /^-[A-Za-z]*[fF]/;
const UNSET_REFERENCE_RE = /^-[A-Za-z]*n/;

/** The variable a written name stands for: `a` of `a[0]`; undefined for no name. */
function variableOf(written: string): string | undefined {
  const name = NAME_RE.exec(written)?.[0];
  const rest = written.slice(name?.length ?? 0);
  return name !== undefined && (rest === "" || rest.startsWith("[")) ? name : undefined;
}

/** The variables of written names, or undefined where the run computes one. */
function variablesOf(written: readonly string[]): string[] | undefined {
  // A computed subscript (`a[$i]`) still writes `a`: only the name before it counts.
  if (written.some((one) => COMPUTED_RE.test(one.split(SUBSCRIPT_OPEN)[0] ?? ""))) {
    return undefined;
  }
  return written.flatMap((one) => variableOf(one) ?? []);
}

/** A collector of what a command writes, which stays unknown once it is. */
class Writes {
  sets: ShellAssignment[] = [];
  unsets: string[] = [];
  locals: string[] = [];
  ends: string[] = [];
  calls: string[] = [];
  isLocal = false;
  isUnknown = false;
  isInWords = false;

  end(names: readonly string[] | undefined): void {
    if (names === undefined) {
      this.isUnknown = true;
    } else {
      appendAll(this.ends, names);
    }
  }

  result(): CommandWrites {
    const { sets, unsets, ends, isLocal, locals, calls } = this;
    if (this.isUnknown) {
      return { kind: "unknown", isInWords: this.isInWords };
    }
    return { kind: "known", sets, isLocal, unsets, ends, locals, calls };
  }
}

/** The operands of a builtin after its options. */
const operandsOf = (words: ShellCommand, program: number): ShellWord[] => {
  const after = words.slice(program + 1);
  const first = after.findIndex((word) => !OPTION_RE.test(word.value));
  return first < 0 ? [] : after.slice(first);
};

const optionsOf = (words: ShellCommand, program: number): string[] =>
  words
    .slice(program + 1)
    .map((word) => word.value)
    .filter((value) => OPTION_RE.test(value));

/** The writes of a declaration builtin's operands (above). */
function declarationWrites(words: ShellCommand, program: number, writes: Writes): void {
  if (optionsOf(words, program).some((option) => FUNCTION_OPTION_RE.test(option))) {
    return;
  }
  if (isReferenceDeclaration(words)) {
    const declared = operandsOf(words, program).flatMap(({ value }) => value.split(ASSIGN));
    writes.end(declared.flatMap((one) => variableOf(one) ?? []));
    return;
  }
  const written = new Set(shellAssignments(words).map(({ word }) => word));
  appendAll(writes.sets, shellAssignments(words));
  writes.isLocal =
    LOCAL_BUILTINS.has(words[program]?.value ?? "") &&
    !optionsOf(words, program).some((option) => GLOBAL_OPTION_RE.test(option));
  const isLocalBuiltin = words[program]?.value === LOCAL;
  for (const word of operandsOf(words, program).filter((one) => !written.has(one))) {
    const name = word.raw.split(ASSIGN)[0] ?? "";
    if (COMPUTED_RE.test(name)) {
      writes.end(undefined);
    } else if (word.value.includes(ASSIGN)) {
      writes.end(variablesOf([word.value.split(ASSIGN)[0] ?? ""]));
    } else if (isLocalBuiltin && writes.isLocal) {
      // `local v` hides the caller's value: in the function `$v` is empty until a set.
      appendAll(writes.locals, variablesOf([name]) ?? []);
    }
  }
}

/** The writes of a command with no program: its `NAME=value` words and its element writes. */
function assignmentWrites(words: ShellCommand, writes: Writes): void {
  appendAll(writes.sets, shellAssignments(words));
  const elements = words.filter((word) => !ASSIGNMENT_RE.test(word.raw));
  writes.end(variablesOf(elements.map((word) => word.raw.split(ASSIGN)[0] ?? "")));
}

/** The names `unset` empties, ends (elements, references), or any name. */
function unsetWrites(words: ShellCommand, program: number, writes: Writes): void {
  const options = optionsOf(words, program);
  if (options.some((option) => FUNCTION_OPTION_RE.test(option))) {
    return;
  }
  const operands = operandsOf(words, program).map((word) => word.value);
  const names = variablesOf(operands);
  const isReference = options.some((option) => UNSET_REFERENCE_RE.test(option));
  if (names === undefined || isReference) {
    writes.end(names);
    return;
  }
  // An element's unset moves the later elements of `"${a[@]}"`: the array's value is not read.
  appendAll(
    writes.unsets,
    operands.filter((one) => variableOf(one) === one),
  );
  writes.end(operands.flatMap((one) => (variableOf(one) === one ? [] : (variableOf(one) ?? []))));
}

/** The name `printf -v NAME` or `printf -vNAME` sets. */
function printfNames(words: ShellCommand, program: number): string[] {
  const option = words[program + 1]?.value ?? "";
  if (option === PRINTF_NAME_OPTION) {
    return [words[program + 2]?.value ?? ""];
  }
  return option.startsWith(PRINTF_NAME_OPTION) ? [option.slice(PRINTF_NAME_OPTION.length)] : [];
}

/** The writes of a builtin that runs as itself, by its name (above). */
function builtinWrites(invocation: Invocation, program: number, writes: Writes): void {
  const { words } = invocation;
  const name = words[program]?.value ?? "";
  if (DECLARATION_BUILTINS.has(name)) {
    declarationWrites(words, program, writes);
  } else if (name === UNSET) {
    unsetWrites(words, program, writes);
  } else if (name === PRINTF) {
    writes.end(variablesOf(printfNames(words, program)));
  } else if (name === LET) {
    const texts = words.slice(program + 1).map((word) => arithmeticWrites(word.value));
    const isComputed = texts.some((one) => one === undefined);
    writes.end(isComputed ? undefined : texts.flatMap((one) => one ?? []));
  } else if (isOpenEval(words)) {
    writes.end(undefined);
  }
  writes.end(variablesOf(writtenNames(words.slice(program))));
  writes.end(name === GETOPTS ? GETOPTS_NAMES : []);
}

/**
 * The writes of a program the run names (above): none where it runs only external programs, any
 * name where it may run a builtin that writes, else maybe a call of each function of the text.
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
    appendAll(writes.calls, named ?? []);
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
  if (COMPUTED_RE.test(words[program]?.raw ?? "")) {
    computedProgramWrites(invocation, program, context, writes);
  } else if (isSourceCommand(words)) {
    writes.end(context.isReadSource(invocation) ? [] : undefined);
  } else if (replacements.isReplaced(invocation, program)) {
    // A call of a function writes what its body writes, which variable-reach.ts reads there.
    const isReadCall = isCall && !replacements.isAfterUnshown(invocation);
    writes.end(isReadCall ? [] : undefined);
  } else {
    builtinWrites(invocation, program, writes);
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
  return writes.result();
}
