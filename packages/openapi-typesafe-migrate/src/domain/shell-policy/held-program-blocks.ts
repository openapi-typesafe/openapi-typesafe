import type { Finding } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { runsScriptsByName } from "../package-script-calls.js";
import { shellAssignments } from "../shell-assignments.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { offsetsInSpan, spanCover } from "../source/span-cover.js";
import { valueStep } from "./unrun-values.js";

/**
 * The renames of an invocation are atomic (proven-rename.ts) also where its program is a
 * variable (ADR-048, twenty-first review): `GEN=openapi-typescript; FLAGS=-it; npx $GEN a.yaml
 * $FLAGS` renames the name where the value is set, far from the flags. Where a command that runs
 * the variable as its program has a word that blocks a rename (a variable of old flags), the
 * value keeps the old name too, with a step at it, so the generator never gets the old flags.
 * A set before a program that runs package scripts by name (`GEN=openapi-typescript npm run g`)
 * is held too: the script reads the value, and its own words (its flags) are migrated where it is
 * written, so a rename here would leave the two out of step. So is an exported value (`export
 * GEN=openapi-typescript; npm run g`): the script that the manager runs reads it. A held value
 * keeps every command that runs it as it is (round 20): the flags after `$GEN` are not renamed
 * in any of them, and the value's step names them.
 */

/** A program word that is one variable: `$GEN`, `${GEN}`, `"$GEN"`. */
const VARIABLE_PROGRAM_RE = /^"?\$\{?([A-Za-z_]\w*)\}?"?$/;
/** The builtins that export the names they are given (`declare -x`, `typeset -x`). */
const EXPORT = "export";
const DECLARERS: ReadonlySet<string> = new Set(["declare", "typeset", "local"]);
const EXPORT_OPTION_RE = /^-[a-zA-Z]*x/;
/** `set -a` and `set -o allexport` export every name set after them. */
const ALL_EXPORT_RE = /^-[a-zA-Z]*a|^allexport$/;
const NAME_RE = /^[A-Za-z_]\w*/;

/** The variable a program word is as a whole (`$GEN`, `"${GEN}"`), if it is one. */
export const programVariable = (raw: string): string | undefined =>
  VARIABLE_PROGRAM_RE.exec(raw)?.[1];

/** A shell text of a file, and where each of its offsets is in the file. */
export interface PlacedShell {
  readonly text: string;
  readonly fileOffset: (offset: number) => number;
}

/**
 * How a file is read for the rule: its shell texts, and the variable whose value holds an
 * offset of the file where a finding does not name it (a Dockerfile's `ARG` and `ENV` values).
 */
export interface ProgramReading {
  readonly shells: readonly PlacedShell[];
  readonly holderAt?: (offset: number) => string | undefined;
}

/** The variable whose value a finding renames in, if any. */
function holderOf(finding: Finding, reading: ProgramReading): string | undefined {
  const { change, edit } = finding;
  const named = change !== undefined && "inValueOf" in change ? change.inValueOf : undefined;
  return named ?? (edit === undefined ? undefined : reading.holderAt?.(edit.start));
}

/**
 * A word that blocks a rename: one with a blocker span, or a variable whose value of old flags
 * is kept (`flags-in-variable`), which the renamed generator would get as they are.
 */
const isBlocker = ({ blockerSpan, manualStep }: Finding): boolean =>
  blockerSpan !== undefined || manualStep?.kind === "flags-in-variable";

/**
 * What holds a rename in a value back: the variables that run as the program of a command with a
 * blocking word, and the sets before a program that runs package scripts by name.
 */
interface HeldValues {
  readonly names: Set<string>;
  readonly scriptRunSets: Span[];
  /** The commands that run a variable as their program, by the variable's name. */
  readonly uses: Map<string, Span[]>;
}

/** The names a command exports (`export A=1 B`, `declare -x A`), or all for `set -a`. */
function exportedNames(words: ShellCommand): string[] | "all" {
  const at = commandRoles(words).program ?? 0;
  const [program, ...rest] = words.slice(at).map(({ value }) => value);
  if (program === "set" && rest.some((word) => ALL_EXPORT_RE.test(word))) {
    return "all";
  }
  const isDeclared = DECLARERS.has(program ?? "") && rest.some((w) => EXPORT_OPTION_RE.test(w));
  if (program !== EXPORT && !isDeclared) {
    return [];
  }
  return rest.flatMap((word) => (word.startsWith("-") ? [] : (NAME_RE.exec(word) ?? [])));
}

/** The names a text's run of package scripts may read: those it exports, if it runs scripts. */
function exportedToScripts(invocations: readonly { readonly words: ShellCommand }[]) {
  const values = (words: ShellCommand) => words.map(({ value }) => value);
  if (!invocations.some(({ words }) => runsScriptsByName(values(words)))) {
    return [];
  }
  return invocations.flatMap(({ words }) => {
    const names = exportedNames(words);
    return names === "all" ? shellAssignments(words).map(({ name }) => name) : names;
  });
}

/** The held values of one shell text (above); `isBlocked` says whether a span holds a blocker. */
function addHeld(held: HeldValues, shell: PlacedShell, isBlocked: (span: Span) => boolean) {
  const { text, fileOffset } = shell;
  const { invocations } = findInvocations(text);
  for (const name of exportedToScripts(invocations)) {
    held.names.add(name);
  }
  for (const { words } of invocations) {
    const at = commandRoles(words).program;
    const program = words[at ?? -1];
    const name = program && programVariable(program.raw);
    const span = {
      start: fileOffset(words[0]?.start ?? 0),
      end: fileOffset(words.at(-1)?.end ?? 0),
    };
    if (name) {
      held.uses
        .set(name, held.uses.get(name) ?? [])
        .get(name)
        ?.push(span);
    }
    if (name && isBlocked(span)) {
      held.names.add(name);
    }
    if (at !== undefined && runsScriptsByName(words.map(({ value }) => value))) {
      const sets = words.slice(0, at);
      held.scriptRunSets.push(...sets.map((set) => placedSpan(set, fileOffset)));
    }
  }
}

/** The held values of the shells (above). */
function heldValues(findings: readonly Finding[], shells: readonly PlacedShell[]): HeldValues {
  const isBlocked = offsetsInSpan(findings.filter(isBlocker).map(({ offset }) => offset));
  const held: HeldValues = { names: new Set(), scriptRunSets: [], uses: new Map() };
  for (const shell of shells) {
    addHeld(held, shell, isBlocked);
  }
  return held;
}

/** For each held name, whether an offset is in a command that runs it (in log time). */
function heldUseCovers(held: HeldValues): [string, (offset: number) => boolean][] {
  return [...held.names].map((name) => [name, spanCover(held.uses.get(name) ?? [])]);
}

const placedSpan = ({ start, end }: Span, fileOffset: (offset: number) => number): Span => ({
  start: fileOffset(start),
  end: fileOffset(end),
});

/** The held values, and whether a finding's edit is in a set before a script run. */
interface HeldRuns extends HeldValues {
  readonly isScriptRunSet: (finding: Finding) => boolean;
}

/** Whether a finding's edit is held back by the values of the shells. */
function isHeld(finding: Finding, held: HeldRuns, reading: ProgramReading): boolean {
  const name = holderOf(finding, reading);
  return name !== undefined && (held.names.has(name) || held.isScriptRunSet(finding));
}

/**
 * The findings with the renames in the values of blocked program variables kept (above). The
 * file's own text is its one shell unless a reading is given (a Dockerfile's shell forms).
 */
export function heldProgramBlocks(
  findings: readonly Finding[],
  text: string,
  reading: ProgramReading = { shells: [{ text, fileOffset: (offset) => offset }] },
): Finding[] {
  if (!findings.some((finding) => holderOf(finding, reading) !== undefined)) {
    return [...findings];
  }
  const values = heldValues(findings, reading.shells);
  // A set before a script run holds its value: an edit at or after its start, before its end.
  const inSet = spanCover(values.scriptRunSets.map(({ start, end }) => ({ start, end: end - 1 })));
  const held = { ...values, isScriptRunSet: ({ edit }: Finding) => inSet(edit?.start ?? -1) };
  const keptFlags = keptFlagsByName(findings, heldUseCovers(held), reading);
  return findings.flatMap((finding): Finding[] => {
    const { change, edit } = finding;
    if (edit === undefined || keptFlags.dropped.has(finding)) {
      return keptFlags.dropped.has(finding) ? [] : [finding];
    }
    if (!isHeld(finding, held, reading)) {
      return [finding];
    }
    const flags = [...(keptFlags.byName.get(holderOf(finding, reading) ?? "") ?? [])];
    return change?.kind === "command-renamed"
      ? [withKeptFlags(valueStep(edit, change.location, text), flags)]
      : [];
  });
}

/** The flag renames in the commands that run a held value, which are kept, by the value. */
function keptFlagsByName(
  findings: readonly Finding[],
  covers: readonly [string, (offset: number) => boolean][],
  reading: ProgramReading,
) {
  const byName = new Map<string, Set<string>>();
  const dropped = new Set<Finding>();
  for (const finding of findings) {
    const { change, edit } = finding;
    const name = covers.find(([, covers]) => covers(edit?.start ?? -1))?.[0];
    if (name !== undefined && change?.kind === "flag-renamed" && !holderOf(finding, reading)) {
      dropped.add(finding);
      byName
        .set(name, byName.get(name) ?? new Set())
        .get(name)
        ?.add(change.from);
    }
  }
  return { byName, dropped };
}

/** A value step that names the flags kept in the commands that run the value. */
function withKeptFlags(step: Finding, flags: readonly string[]): Finding {
  const { manualStep } = step;
  if (flags.length === 0 || manualStep?.kind !== "old-name-in-command") {
    return step;
  }
  return { ...step, manualStep: { ...manualStep, keptFlags: flags } };
}
