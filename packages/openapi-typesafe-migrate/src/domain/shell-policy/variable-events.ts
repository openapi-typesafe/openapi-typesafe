import { commandRoles } from "../command-roles.js";
import { inputAssignments, isComputedInputName } from "../input-assignments.js";
import { wordExpansions } from "../parameter-expansions.js";
import { DECLARATION_BUILTINS, shellAssignments } from "../shell-assignments.js";
import type { CommandScope, LoopVariable } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { isReferenceDeclaration } from "./open-names.js";
import type { EffectNames } from "./prior-names.js";
import { isSourceCommand } from "./source-paths.js";

/**
 * What each command of a script says of its variables (variable-reach.ts), at its offset in the
 * Source, in its scope: a set and the values it may give, an end of what is known of a name (its
 * value comes from the run), a source of code the tool does not read (it may set any name), and
 * a call of a function of the text. A source of a file the tool reads gives the sets and ends
 * that the file leaves, at the source.
 */

/** A set of a name, the offsets of the assignments whose values it may give. */
export interface SetEvent {
  readonly kind: "set";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
  /** Whether it runs on every path from its scope's start and gives the whole value. */
  readonly isSure: boolean;
  readonly values: readonly number[];
  /** Whether it sets a variable of its function only (`local`, `declare` in a function). */
  readonly isLocal: boolean;
}

export interface EndEvent {
  readonly kind: "end";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
}

export interface SourceEvent {
  readonly kind: "source";
  readonly at: number;
  readonly scope: CommandScope;
}

export interface CallEvent {
  readonly kind: "call";
  readonly callee: string;
  readonly at: number;
  readonly scope: CommandScope;
  readonly isSure: boolean;
}

/** Where a sourced file's names take effect: the source, or a call of a function holding it. */
export interface SourcedPlace {
  readonly at: number;
  readonly scope: CommandScope;
  /** Whether the place runs on every path from its scope's start. */
  readonly isSure: boolean;
}

/**
 * What a file the tool reads leaves (sourced-scripts.ts), one object per file and text. A
 * source refers to it and does not copy its names: a use reads only its own name of it, so N
 * sources of a file of M names cost N + M, not N × M.
 */
export interface SourcedEffect {
  readonly has: (name: string) => boolean;
  readonly names: () => Iterable<string>;
  /** The event a name the file leaves gives at a place. */
  readonly eventAt: (name: string, place: SourcedPlace) => SetEvent | EndEvent;
  /** The names the file leaves, where the effect is a file's (layered-effect.ts). */
  readonly left?: EffectNames;
}

/** A source of a file the tool reads. */
export interface SourcedEvent extends SourcedPlace {
  readonly kind: "sourced";
  readonly effect: SourcedEffect;
}

export type VariableEvent = SetEvent | EndEvent | SourceEvent | SourcedEvent | CallEvent;

/**
 * What a source of a file the tool reads does to the variables at the source, or undefined
 * when the tool does not read the file (sourced-scripts.ts).
 */
export type SourcedEvents = (invocation: Invocation) => VariableEvent[] | undefined;

/**
 * What a text's sources and its shell's earlier texts give (shell-effects.ts): the events of
 * each source, and those at the text's start.
 */
export interface SourceReading {
  readonly eventsAt: SourcedEvents;
  readonly startEvents: readonly VariableEvent[];
  /** Whether the project's scripts call a function of the text (function-caller-events.ts). */
  readonly isCalledOutside?: (functionName: string) => boolean;
}

const NO_SOURCED_EVENTS: SourcedEvents = () => undefined;
const EVAL = "eval";
/** Text an eval reads that the run gives: an expansion or a backquote. */
const OPEN_TEXT_RE = /[$`]/;
/** The builtins that set a variable of the function they run in, unless `-g` says global. */
const LOCAL_BUILTINS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);
const GLOBAL_OPTION_RE = /^-[A-Za-z]*g/;
const PRINTF = "printf";
const UNSET = "unset";
/** `unset -f` removes functions, `unset -n` a name reference: neither a variable's value. */
const UNSET_FUNCTION_RE = /^-[A-Za-z]*f/;
const UNSET_REFERENCE_RE = /^-[A-Za-z]*n/;
const OPTION_PREFIX = "-";
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PRINTF_NAME_OPTION = "-v";
const ASSIGNING_USE = "assign";

/** The names `${F:=x}` and `${F=x}` set when the run left them unset or empty. */
const expansionAssignments = (words: ShellCommand): string[] =>
  words
    .flatMap((word) => wordExpansions(word.raw))
    .filter((expansion) => expansion.use === ASSIGNING_USE)
    .map((expansion) => expansion.name);

/** The name `printf -v NAME` or `printf -vNAME` sets from text it formats at run time. */
function printfNames(words: ShellCommand, program: number): string[] {
  if (words[program]?.value !== PRINTF) {
    return [];
  }
  const option = words[program + 1]?.value ?? "";
  if (option === PRINTF_NAME_OPTION) {
    return [words[program + 2]?.value ?? ""].filter(Boolean);
  }
  return option.startsWith(PRINTF_NAME_OPTION) ? [option.slice(PRINTF_NAME_OPTION.length)] : [];
}

/** A name the run computes: an expansion or a command substitution in it. */
const COMPUTED_NAME_RE = /[$`]/;
const ASSIGN = "=";

/**
 * Whether a command sets a variable whose name the run computes (`declare "$N=-it"`, `export
 * "$N=…"`, `printf -v "$N"`, `read "$N"`): an open write, which may set any name, so it ends
 * what is known of every name read after it, as code the tool does not read does.
 */
function isComputedWrite(words: ShellCommand, program: number): boolean {
  const builtin = words[program]?.value ?? "";
  if (DECLARATION_BUILTINS.has(builtin)) {
    return words
      .slice(program + 1)
      .filter((word) => !word.value.startsWith(OPTION_PREFIX))
      .some((word) => COMPUTED_NAME_RE.test(word.raw.split(ASSIGN)[0] ?? ""));
  }
  if (builtin === PRINTF) {
    return printfNames(words, program).some((name) => COMPUTED_NAME_RE.test(name));
  }
  return isComputedInputName(words);
}

/** Whether a command is eval of text the run gives, which may set any name. */
const isOpenEval = (words: ShellCommand, program: number): boolean =>
  words[program]?.value === EVAL &&
  words.slice(program + 1).some((word) => OPEN_TEXT_RE.test(word.raw));

/** Whether a declaration builtin sets a variable of its function: not global by `-g`. */
const isLocalDeclaration = (words: ShellCommand, program: number): boolean =>
  LOCAL_BUILTINS.has(words[program]?.value ?? "") &&
  !words.slice(program + 1).some((word) => GLOBAL_OPTION_RE.test(word.value));

const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;

/** Whether a value's text expands a name (`$NAME`, `${NAME}`, `${NAME:-x}`), not a longer one. */
function expandsName(raw: string, name: string): boolean {
  for (const written of [`$${name}`, `\${${name}`]) {
    for (let at = raw.indexOf(written); at >= 0; at = raw.indexOf(written, at + 1)) {
      if (!NAME_CHARACTER_RE.test(raw[at + written.length] ?? "")) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The ends of a declaration of name references (ADR-048, twentieth review): `$r` then reads, and
 * a set of `r` writes, the variable the value names, which the tool does not follow, so both
 * names are no longer known.
 */
function referenceEnds({ words, scope }: Invocation): EndEvent[] {
  return shellAssignments(words).flatMap(({ name, value, word }) =>
    [name, value]
      .filter((one) => NAME_RE.test(one))
      .map((one): EndEvent => ({ kind: "end", name: one, at: word.start, scope })),
  );
}

/** The sets of a command that sets variables of its shell: `F=x`, `export F=x`. */
function setEvents(invocation: Invocation, program: number | undefined): (SetEvent | EndEvent)[] {
  const { words, scope, isOnEveryPath } = invocation;
  if (program !== undefined && !DECLARATION_BUILTINS.has(words[program]?.value ?? "")) {
    return [];
  }
  const isLocal = program !== undefined && isLocalDeclaration(words, program);
  if (isReferenceDeclaration(words)) {
    return referenceEnds(invocation);
  }
  // An append keeps the value before it, so it gives no whole value; so does a set whose value
  // expands the name itself (`PATH=./bin:$PATH`, `FLAGS="$FLAGS -x"`).
  return shellAssignments(words).map(({ name, word, isAppend, head }) => {
    const isSure = isOnEveryPath && !isAppend && !expandsName(word.raw.slice(head), name);
    return { kind: "set", name, at: word.start, scope, isSure, values: [word.start], isLocal };
  });
}

/**
 * The names `unset` empties, as sets of no value: a second shell started after it gets none
 * of them either. A name reference's target is not known, so `unset -n` ends what is known.
 */
function unsetEvents(invocation: Invocation, program: number | undefined): VariableEvent[] {
  const { words, scope, isOnEveryPath } = invocation;
  if (program === undefined || words[program]?.value !== UNSET) {
    return [];
  }
  const after = words.slice(program + 1);
  const options = after.filter((word) => word.value.startsWith(OPTION_PREFIX));
  if (options.some((word) => UNSET_FUNCTION_RE.test(word.value))) {
    return [];
  }
  const isReference = options.some((word) => UNSET_REFERENCE_RE.test(word.value));
  const at = words[program]?.start ?? 0;
  return after
    .filter((word) => NAME_RE.test(word.value))
    .map((word): VariableEvent => {
      const { value: name } = word;
      return isReference
        ? { kind: "end", name, at, scope }
        : { kind: "set", name, at, scope, isSure: isOnEveryPath, values: [], isLocal: false };
    });
}

/**
 * What a source or an eval does: the events of a file the tool reads, or else a source of code
 * the tool does not read.
 */
function sourceEvents(invocation: Invocation, sourced: SourcedEvents): VariableEvent[] {
  const { words, scope } = invocation;
  const { program } = commandRoles(words);
  if (isOpenEval(words, program ?? -1) || isComputedWrite(words, program ?? -1)) {
    return [{ kind: "source", at: words[0]?.start ?? 0, scope }];
  }
  if (!isSourceCommand(words)) {
    return [];
  }
  return sourced(invocation) ?? [{ kind: "source", at: words[0]?.start ?? 0, scope }];
}

/**
 * The names a command gives a value the run computes: `read`, `mapfile`, `printf -v`, and
 * `${F:=x}` (an end of what the tool knows of them).
 */
export const endedNames = (words: ShellCommand, program: number | undefined): string[] => [
  ...inputAssignments(words),
  ...printfNames(words, program ?? -1),
  ...expansionAssignments(words),
];

/** What one command says of the variables, given the functions the text defines. */
export function commandEvents(
  invocation: Invocation,
  functions: ReadonlySet<string>,
  sourced: SourcedEvents = NO_SOURCED_EVENTS,
): VariableEvent[] {
  const { words, scope } = invocation;
  const at = words[0]?.start ?? 0;
  const { program } = commandRoles(words);
  const events: VariableEvent[] = sourceEvents(invocation, sourced);
  const ends = endedNames(words, program);
  events.push(...ends.map((name) => ({ kind: "end", name, at, scope }) as const));
  const callee = program === undefined ? undefined : words[program]?.value;
  if (callee !== undefined && functions.has(callee)) {
    events.push({ kind: "call", callee, at, scope, isSure: invocation.isOnEveryPath });
  } else if (!isSourceCommand(words)) {
    // A call of a function that a sourced file defines (shell-effects.ts).
    events.push(...(sourced(invocation) ?? []));
  }
  events.push(...setEvents(invocation, program), ...unsetEvents(invocation, program));
  return events;
}

/**
 * A command's events with each set of a name reference read as an end (ADR-048, twenty-first
 * review): `declare -n r` then `r=c` makes `$r` read `c`, which the tool does not follow.
 */
export const referenceSetEnds = (
  events: readonly VariableEvent[],
  references: ReadonlySet<string>,
): VariableEvent[] =>
  events.map((event) =>
    event.kind === "set" && references.has(event.name)
      ? { kind: "end", name: event.name, at: event.at, scope: event.scope }
      : event,
  );

/** The end that a loop's name gets where the loop is written. */
export const loopEvent = ({ name, offset, scope }: LoopVariable): EndEvent => ({
  kind: "end",
  name,
  at: offset,
  scope,
});
