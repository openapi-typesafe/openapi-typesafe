import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { decideGroups, type LinkedMember } from "../linked-renames.js";
import { appendAll } from "../list-append.js";
import { argumentAssignments, shellAssignments } from "../shell-assignments.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { WRITERS } from "../shell-invocations/producer-texts.js";
import { isSafeProgram } from "../shell-invocations/safe-programs.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { offsetsInSpan } from "../source/span-cover.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { expansionHolder } from "./default-value-holder.js";

/**
 * The readers of a value that names the generator (ADR-048, stage e). A value is renamed only
 * together with every reader, so a reader that refuses holds it, with a step at both ends:
 *
 * - a command that runs the variable as its program and keeps old flags after it (`$C a.yaml
 *   -it` where C is set in another step): the renamed generator would get the old flags;
 * - a program that gets the variable in its environment and that the tool does not read: an
 *   exported value (`export G=…`, `declare -x`, `set -a`), a set before or after the program
 *   (`G=… bash child.sh`, `env G=… node x.js`), or a line written to an environment file
 *   (`echo "C=…" >> "$GITHUB_ENV"`) and a later program. The tool cannot see how that program
 *   uses the value, so a value renamed alone could break or mix its use there.
 *
 * An open caller renames with a step (caller-groups.ts) and an open reader keeps: a caller only
 * passes words that may hold an old flag, while a reader gets the very value the tool renames.
 * A value that sets another (`D=$C`, `echo "D=$C" >> "$GITHUB_ENV"`) links the two, so a reader
 * of D holds C, through decideGroups also in a cycle.
 */

/** A shell text of a file, and where each of its offsets is in the file. */
export interface PlacedShell {
  readonly text: string;
  readonly fileOffset: (offset: number) => number;
}

/** Why a value is held: the reader that refuses, where it is, and what it does. */
export type ValueHold =
  | { readonly kind: "reader-flags"; readonly reader: CallerFlags; readonly offset: number }
  | { readonly kind: "open-reader"; readonly location: string; readonly offset: number };

/** A variable that a step names (`$C`, `$$N`, `${C}`, `"$C"`), as its name. */
const STEP_VARIABLE_RE = /^"?\$+[{(]?([A-Za-z_]\w*)[})]?"?$/;
/** A program word that expands a variable with a default or an alternative (`${G:-…}`). */
const STEP_EXPANSION_RE = /^"?\$\{([A-Za-z_]\w*):?([-=+])/;

/** The holder a step's variable reads: a variable, or the text of an expansion of one. */
function stepHolder(variable: string): string | undefined {
  const plain = STEP_VARIABLE_RE.exec(variable)?.[1];
  const [, name, operator] = STEP_EXPANSION_RE.exec(variable) ?? [];
  return plain ?? (name === undefined ? undefined : expansionHolder(name, operator));
}
/**
 * The variables whose value a value takes as it is (`$C`, `${C}`); `${C:+…}` and the other
 * parameter expansions test or change it, so they pass on no value of C.
 */
const REFERENCE_RE = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
/** A line a writer writes as an assignment (`C=…`, `"C=…"`). */
const WRITTEN_ASSIGNMENT_RE = /^["']?([A-Za-z_]\w*)=/;
/** `set -a` and `set -o allexport` export every name set after them. */
const ALL_EXPORT_RE = /^-[a-zA-Z]*a|^allexport$/;
const EXPORT_OPTION_RE = /^-[a-zA-Z]*x/;
const EXPORTERS: ReadonlySet<string> = new Set(["export"]);
const DECLARERS: ReadonlySet<string> = new Set(["declare", "typeset"]);
const SET = "set";
/**
 * Builtins that read no variable of their environment as a program would: they change the
 * shell itself, or test and move through its state.
 */
const SHELL_BUILTINS: ReadonlySet<string> = new Set([
  ...["cd", "export", "declare", "typeset", "local", "readonly", "unset", "set", "shift"],
  ...["exit", "return", "true", "false", "test", "[", "[[", "read", "wait", "pushd", "popd"],
  ...[":", "echo", "printf", "break", "continue", "trap", "umask", "ulimit", "hash", "type"],
  // `alias gen='npx …'` defines an alias, which the call graph reads: its `gen=` is no value
  // given to a program's environment (round 27, av-alias-flags).
  ...["alias", "unalias", "let", "shopt", "enable", "getopts"],
]);

/** What the readers of a file's values are read from. */
export interface ValueFile {
  readonly findings: readonly Finding[];
  readonly shells: readonly PlacedShell[];
  readonly locate: Locate;
  /** The variable whose value a finding renames in, if any. */
  readonly holderOf: (finding: Finding) => string | undefined;
}

/** A command of a file: its words, where it is in the file, and the shell it is in. */
interface PlacedCommand {
  readonly words: ShellCommand;
  readonly span: Span;
  readonly shell: number;
  readonly fileOffset: (offset: number) => number;
}

/**
 * The commands a text runs where they are written: not those a value holds (`G="npx …"`), which
 * run where the value is expanded, so the commands that expand it are their readers.
 */
export const runCommands = (text: string): ShellCommand[] =>
  findInvocations(text).invocations.flatMap(({ words, heldBy }) =>
    (heldBy?.length ?? 0) === 0 ? [words] : [],
  );

/** The commands of the shells, in the order of the file. */
function placedCommands(shells: readonly PlacedShell[]): PlacedCommand[] {
  return shells.flatMap(({ text, fileOffset }, shell) =>
    runCommands(text).map((words) => ({
      words,
      span: { start: fileOffset(words[0]?.start ?? 0), end: fileOffset(words.at(-1)?.end ?? 0) },
      shell,
      fileOffset,
    })),
  );
}

/**
 * Whether a finding is about a run of the generator: any rename or step of the policy there
 * (its name, its flags, a value it runs), which reads that command where it is written.
 */
const isGeneratorFinding = ({ change, manualStep }: Finding): boolean =>
  change !== undefined || manualStep !== undefined;

/** Whether a command runs a program that may read its environment where the tool cannot see. */
export function isEnvironmentReader(
  command: { readonly words: ShellCommand; readonly span: Span },
  hasGenerator: (span: Span) => boolean,
): boolean {
  const { words, span } = command;
  const at = commandRoles(words).program;
  const program = at === undefined ? undefined : words[at];
  if (at === undefined || program === undefined || STEP_VARIABLE_RE.test(program.raw)) {
    return false;
  }
  const isGenerator = hasGenerator(span);
  return !(SHELL_BUILTINS.has(program.value) || isSafeProgram(words, at) || isGenerator);
}

/** The names a command exports from here on (`export A=1 B`, `declare -x A`), or all. */
function exportedNames(words: ShellCommand): string[] | "all" {
  const at = commandRoles(words).program ?? 0;
  const [program = "", ...rest] = words.slice(at).map(({ value }) => value);
  if (program === SET && rest.some((word) => ALL_EXPORT_RE.test(word))) {
    return "all";
  }
  const isDeclared = DECLARERS.has(program) && rest.some((word) => EXPORT_OPTION_RE.test(word));
  if (!(EXPORTERS.has(program) || isDeclared)) {
    return [];
  }
  return rest.flatMap((word) => (word.startsWith("-") ? [] : [word.split("=")[0] ?? ""]));
}

/** The sets a command gives only its own program: sets before it, and `env`-style arguments. */
function setsForProgram(words: ShellCommand) {
  const at = commandRoles(words).program;
  if (at === undefined) {
    return [];
  }
  const before = shellAssignments(words).filter(({ word }) => word.start < (words[at]?.start ?? 0));
  return [...before, ...argumentAssignments(words)];
}

/** The names a command gives only its own program (above). */
const namesForProgram = (words: ShellCommand): string[] =>
  setsForProgram(words).map(({ name }) => name);

/**
 * The names whose every rename is in a set that only one program gets (`env GEN=… make`,
 * `G=… bash child.sh`): no later `$GEN` of the shell reads that value, so they link to nothing
 * else and only that program reads them.
 */
function programOnlyNames(file: ValueFile, commands: readonly PlacedCommand[]): Set<string> {
  const spans = commands.flatMap(({ words, fileOffset }) =>
    setsForProgram(words).map(({ word }) => ({
      start: fileOffset(word.start),
      end: fileOffset(word.end),
    })),
  );
  const isProgramOnly = new Map<string, boolean>();
  for (const finding of file.findings) {
    const name = file.holderOf(finding);
    const at = finding.edit?.start ?? finding.offset;
    if (name !== undefined) {
      const isIn = spans.some(({ start, end }) => start <= at && at < end);
      isProgramOnly.set(name, (isProgramOnly.get(name) ?? true) && isIn);
    }
  }
  return new Set([...isProgramOnly].flatMap(([name, only]) => (only ? [name] : [])));
}

/** The state of one shell as its commands are read in order: what it exports so far. */
interface ExportState {
  isAll: boolean;
  readonly names: Set<string>;
}

/** The names a command makes the environment of the programs after it hold. */
function addExports(state: ExportState, words: ShellCommand): void {
  const names = exportedNames(words);
  if (names === "all") {
    state.isAll = true;
    return;
  }
  const set = state.isAll ? shellAssignments(words).map(({ name }) => name) : [];
  for (const name of [...names, ...set]) {
    state.names.add(name);
  }
}

/** The names a writer command writes to a file as assignments, whose value names a holder. */
function writtenNames(command: PlacedCommand, held: ReadonlyMap<number, string>): string[] {
  const at = commandRoles(command.words).program;
  if (at === undefined || !WRITERS.has(command.words[at]?.value ?? "")) {
    return [];
  }
  const { start, end } = command.span;
  return [...held].flatMap(([offset, name]) => (start <= offset && offset <= end ? [name] : []));
}

/** The open readers of the file's values: the first program that may read each exported name. */
function openReaders(file: ValueFile, commands: readonly PlacedCommand[]) {
  const hasGenerator = offsetsInSpan(
    file.findings
      .filter((finding) => isGeneratorFinding(finding) && file.holderOf(finding) === undefined)
      .map(({ offset }) => offset),
  );
  const held = new Map<number, string>();
  for (const finding of file.findings) {
    const name = file.holderOf(finding);
    if (name !== undefined) {
      held.set(finding.edit?.start ?? finding.offset, name);
    }
  }
  const states = new Map<number, ExportState>();
  const written = new Set<string>();
  const readers: [string, ValueHold][] = [];
  for (const command of commands) {
    const state = states.get(command.shell) ?? { isAll: false, names: new Set<string>() };
    states.set(command.shell, state);
    if (isEnvironmentReader(command, hasGenerator)) {
      const names = [...state.names, ...written, ...namesForProgram(command.words)];
      const at = { location: file.locate(command.span.start), offset: command.span.start };
      appendAll(
        readers,
        names.map((name): [string, ValueHold] => [name, { kind: "open-reader", ...at }]),
      );
    }
    addExports(state, command.words);
    for (const name of writtenNames(command, held)) {
      written.add(name);
    }
  }
  return readers;
}

/** The readers that keep old flags after a variable they run as their program. */
function flagReaders(findings: readonly Finding[]): [string, ValueHold][] {
  return findings.flatMap(({ offset, manualStep }): [string, ValueHold][] => {
    if (manualStep?.kind !== "variable-not-only-generator" || manualStep.flags.length === 0) {
      return [];
    }
    const name = stepHolder(manualStep.variable);
    const reader = { location: manualStep.location, flags: manualStep.flags };
    return name === undefined ? [] : [[name, { kind: "reader-flags", reader, offset }]];
  });
}

/** The links between values: a value that expands another (`D=$C`, a written `D=$C`). */
function valueLinks(commands: readonly PlacedCommand[]): string[][] {
  return commands.flatMap(({ words }) => {
    const set = [...shellAssignments(words), ...argumentAssignments(words)].map(
      ({ name, word }) => [name, word.raw] as const,
    );
    const written = words.flatMap(({ raw }) => {
      const name = WRITTEN_ASSIGNMENT_RE.exec(raw)?.[1];
      return name === undefined ? [] : [[name, raw] as const];
    });
    return [...set, ...written].flatMap(([name, raw]) => {
      const references = [...raw.matchAll(REFERENCE_RE)].flatMap(
        ([, braced, plain]) => braced ?? plain ?? [],
      );
      return references.length === 0 ? [] : [[name, ...references]];
    });
  });
}

/**
 * The held values of a file, by name, with the first reader that holds each (above). Only the
 * names that hold a rename are asked about.
 */
export function valueHolds(file: ValueFile): Map<string, ValueHold> {
  const names = new Set(file.findings.flatMap((finding) => file.holderOf(finding) ?? []));
  if (names.size === 0) {
    return new Map();
  }
  const commands = placedCommands(file.shells);
  const programOnly = programOnlyNames(file, commands);
  const isShared = ([name]: readonly [string, ...unknown[]]) => !programOnly.has(name);
  const refusals = [...flagReaders(file.findings).filter(isShared), ...openReaders(file, commands)];
  const links = valueLinks(commands).filter((ends) => ends.every((end) => !programOnly.has(end)));
  const members: LinkedMember<ValueHold>[] = [
    ...refusals.map(([name, hold]) => ({ ends: [name], refusal: hold })),
    ...links.map((ends) => ({ ends, refusal: undefined })),
  ];
  const asked = [...names];
  const decided = decideGroups([
    ...members,
    ...asked.map((name) => ({ ends: [name], refusal: undefined })),
  ]);
  const holds = new Map<string, ValueHold>();
  asked.forEach((name, index) => {
    const hold = decided[members.length + index];
    if (hold !== undefined) {
      holds.set(name, hold);
    }
  });
  return holds;
}
