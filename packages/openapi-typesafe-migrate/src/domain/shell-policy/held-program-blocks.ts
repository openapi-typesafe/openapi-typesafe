import type { Finding } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { runsScriptsByName } from "../package-script-calls.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { Span } from "../source/span.js";
import { valueStep } from "./unrun-values.js";

/**
 * The renames of an invocation are atomic (atomic-renames.ts) also where its program is a
 * variable (ADR-048, twenty-first review): `GEN=openapi-typescript; FLAGS=-it; npx $GEN a.yaml
 * $FLAGS` renames the name where the value is set, far from the flags. Where a command that runs
 * the variable as its program has a word that blocks a rename (a variable of old flags), the
 * value keeps the old name too, with a step at it, so the generator never gets the old flags.
 * A set before a program that runs package scripts by name (`GEN=openapi-typescript npm run g`)
 * is held too: the script reads the value, and its own words (its flags) are migrated where it is
 * written, so a rename here would leave the two out of step.
 */

/** A program word that is one variable: `$GEN`, `${GEN}`, `"$GEN"`. */
const VARIABLE_PROGRAM_RE = /^"?\$\{?([A-Za-z_]\w*)\}?"?$/;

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
}

/** The held values of the shells (above). */
function heldValues(findings: readonly Finding[], shells: readonly PlacedShell[]): HeldValues {
  const blockers = findings.filter(isBlocker);
  const held: HeldValues = { names: new Set(), scriptRunSets: [] };
  for (const { text, fileOffset } of shells) {
    for (const { words } of findInvocations(text).invocations) {
      const at = commandRoles(words).program;
      const program = words[at ?? -1];
      const name = program && VARIABLE_PROGRAM_RE.exec(program.raw)?.[1];
      const start = fileOffset(words[0]?.start ?? 0);
      const end = fileOffset(words.at(-1)?.end ?? 0);
      if (name && blockers.some(({ offset }) => offset >= start && offset <= end)) {
        held.names.add(name);
      }
      if (at !== undefined && runsScriptsByName(words.map(({ value }) => value))) {
        const sets = words.slice(0, at);
        held.scriptRunSets.push(...sets.map((set) => placedSpan(set, fileOffset)));
      }
    }
  }
  return held;
}

const placedSpan = ({ start, end }: Span, fileOffset: (offset: number) => number): Span => ({
  start: fileOffset(start),
  end: fileOffset(end),
});

/** Whether a finding's edit is held back by the values of the shells. */
function isHeld(finding: Finding, held: HeldValues, reading: ProgramReading): boolean {
  const name = holderOf(finding, reading);
  const at = finding.edit?.start ?? -1;
  return (
    name !== undefined &&
    (held.names.has(name) || held.scriptRunSets.some(({ start, end }) => at >= start && at < end))
  );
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
  const held = heldValues(findings, reading.shells);
  return findings.flatMap((finding): Finding[] => {
    const { change, edit } = finding;
    if (edit === undefined || !isHeld(finding, held, reading)) {
      return [finding];
    }
    return change?.kind === "command-renamed" ? [valueStep(edit, change.location, text)] : [];
  });
}
