import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { EmbeddedScript } from "../source/embedded-script.js";
import { sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { offsetsInSpan, spanCover } from "../source/span-cover.js";
import { defaultValueHolders } from "./default-value-holder.js";
import { valueStep } from "./unrun-values.js";
import { type PlacedShell, type ValueHold, valueHolds } from "./value-readers.js";

export type { PlacedShell } from "./value-readers.js";

/**
 * The renames of an invocation are atomic (proven-rename.ts) also where its program is a
 * variable (ADR-048, twenty-first review): `GEN=openapi-typescript; FLAGS=-it; npx $GEN a.yaml
 * $FLAGS` renames the name where the value is set, far from the flags. Where a command that runs
 * the variable as its program has a word that blocks a rename (a variable of old flags), the
 * value keeps the old name too, with a step at it, so the generator never gets the old flags.
 * A value whose readers refuse is held the same way (value-readers.ts): a command that keeps old
 * flags after it, or a program that gets it in its environment and that the tool does not read
 * (`export GEN=openapi-typescript; npm run g`, `GEN=… bash child.sh`); the value's step names
 * that reader, and the reader gets a step that names the value. A held value keeps every command
 * that runs it as it is (round 20): the flags after `$GEN` are not renamed in any of them, and
 * the value's step names them.
 */

/** The shells of embedded reads, each with the map of its offsets into the file. */
export const readShells = (reads: readonly { readonly script: EmbeddedScript }[]): PlacedShell[] =>
  reads.map(({ script }) => ({
    text: script.text,
    fileOffset: (offset: number) => sourceOffset(script.map, offset),
  }));

/** A program word that is one variable: `$GEN`, `${GEN}`, `"$GEN"`. */
const VARIABLE_PROGRAM_RE = /^"?\$\{?([A-Za-z_]\w*)\}?"?$/;

/** The variable a program word is as a whole (`$GEN`, `"${GEN}"`), if it is one. */
export const programVariable = (raw: string): string | undefined =>
  VARIABLE_PROGRAM_RE.exec(raw)?.[1];

/**
 * How a file is read for the rule: its shell texts, and the variable whose value holds an
 * offset of the file where a finding does not name it (a Dockerfile's `ARG` and `ENV` values).
 */
export interface ProgramReading {
  readonly shells: readonly PlacedShell[];
  readonly holderAt?: (offset: number) => string | undefined;
}

/**
 * The variable whose value a finding renames in, if any: the value it is in, or the variable a
 * default of an expansion gives it to (default-value-holder.ts).
 */
function holderOf(
  finding: Finding,
  reading: ProgramReading,
  defaultHolder: (offset: number) => string | undefined,
): string | undefined {
  const { change, edit } = finding;
  const named = change !== undefined && "inValueOf" in change ? change.inValueOf : undefined;
  if (named !== undefined || edit === undefined) {
    return named;
  }
  const isRename = change?.kind === "command-renamed";
  const held = reading.holderAt?.(edit.start);
  return held ?? (isRename ? defaultHolder(edit.start) : undefined);
}

/**
 * A word that blocks a rename: one with a blocker span, or a variable whose value of old flags
 * is kept (`flags-in-variable`), which the renamed generator would get as they are.
 */
const isBlocker = ({ blockerSpan, manualStep }: Finding): boolean =>
  blockerSpan !== undefined || manualStep?.kind === "flags-in-variable";

/** What holds a rename in a value back: the variables a command with a blocking word runs. */
interface HeldValues {
  readonly names: Set<string>;
  /** The commands that run a variable as their program, by the variable's name. */
  readonly uses: Map<string, Span[]>;
}

/** The held values of one shell text (above); `isBlocked` says whether a span holds a blocker. */
function addHeld(held: HeldValues, shell: PlacedShell, isBlocked: (span: Span) => boolean) {
  const { text, fileOffset } = shell;
  for (const { words } of findInvocations(text).invocations) {
    const program = words[commandRoles(words).program ?? -1];
    const name = program && programVariable(program.raw);
    if (!name) {
      continue;
    }
    const span = {
      start: fileOffset(words[0]?.start ?? 0),
      end: fileOffset(words.at(-1)?.end ?? 0),
    };
    held.uses
      .set(name, held.uses.get(name) ?? [])
      .get(name)
      ?.push(span);
    if (isBlocked(span)) {
      held.names.add(name);
    }
  }
}

/** The held values of the shells (above). */
function heldValues(findings: readonly Finding[], shells: readonly PlacedShell[]): HeldValues {
  const isBlocked = offsetsInSpan(findings.filter(isBlocker).map(({ offset }) => offset));
  const held: HeldValues = { names: new Set(), uses: new Map() };
  for (const shell of shells) {
    addHeld(held, shell, isBlocked);
  }
  return held;
}

/** For each held name, whether an offset is in a command that runs it (in log time). */
function heldUseCovers(held: HeldValues): [string, (offset: number) => boolean][] {
  return [...held.names].map((name) => [name, spanCover(held.uses.get(name) ?? [])]);
}

/**
 * The findings with the renames in the values of blocked program variables kept (above). The
 * file's own text is its one shell unless a reading is given (a Dockerfile's shell forms).
 */
export function heldProgramBlocks(
  findings: readonly Finding[],
  text: string,
  locate: Locate,
  reading: ProgramReading = { shells: [{ text, fileOffset: (offset) => offset }] },
): Finding[] {
  const defaultHolder = defaultValueHolders(text);
  const holder = (finding: Finding) => holderOf(finding, reading, defaultHolder);
  if (!findings.some((finding) => holder(finding) !== undefined)) {
    return [...findings];
  }
  const held = heldValues(findings, reading.shells);
  const holds = valueHolds({ findings, shells: reading.shells, locate, holderOf: holder });
  for (const name of holds.keys()) {
    held.names.add(name);
  }
  const keptFlags = keptFlagsByName(findings, heldUseCovers(held), holder);
  const kept = findings.flatMap((finding): Finding[] => {
    const { change, edit } = finding;
    const name = holder(finding);
    if (keptFlags.dropped.has(finding) || edit === undefined || name === undefined) {
      return keptFlags.dropped.has(finding) ? [] : [finding];
    }
    if (!held.names.has(name)) {
      return [finding];
    }
    if (change?.kind !== "command-renamed") {
      return [];
    }
    const flags = [...(keptFlags.byName.get(name) ?? [])];
    const step = withKeptFlags(valueStep(edit, change.location, text), flags);
    return [withHold(step, holds.get(name))];
  });
  return withReaderEnds(kept, holds, valuePlaces(findings, holds, holder));
}

/** Where each held value was kept: the first rename of the generator in it. */
function valuePlaces(
  findings: readonly Finding[],
  holds: ReadonlyMap<string, ValueHold>,
  holder: (finding: Finding) => string | undefined,
): Map<string, string> {
  const places = new Map<string, string>();
  for (const finding of findings) {
    const name = holder(finding) ?? "";
    const { change } = finding;
    if (holds.has(name) && change?.kind === "command-renamed" && !places.has(name)) {
      places.set(name, change.location);
    }
  }
  return places;
}

/** The flag renames in the commands that run a held value, which are kept, by the value. */
function keptFlagsByName(
  findings: readonly Finding[],
  covers: readonly [string, (offset: number) => boolean][],
  holder: (finding: Finding) => string | undefined,
) {
  const byName = new Map<string, Set<string>>();
  const dropped = new Set<Finding>();
  for (const finding of findings) {
    const { change, edit } = finding;
    const name = covers.find(([, covers]) => covers(edit?.start ?? -1))?.[0];
    if (name !== undefined && change?.kind === "flag-renamed" && !holder(finding)) {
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

/** A value step that names the reader that held it, if one did. */
function withHold(step: Finding, hold: ValueHold | undefined): Finding {
  const { manualStep } = step;
  if (hold === undefined || manualStep?.kind !== "old-name-in-command") {
    return step;
  }
  const named =
    hold.kind === "reader-flags" ? { calledWith: hold.reader } : { readBy: hold.location };
  return { ...step, manualStep: { ...manualStep, ...named } };
}

/**
 * The findings with a step at the reader end of each held value: the reader that keeps old
 * flags names where the value was kept, and an open reader gets a step of its own.
 */
function withReaderEnds(
  findings: readonly Finding[],
  holds: ReadonlyMap<string, ValueHold>,
  keptAt: ReadonlyMap<string, string>,
): Finding[] {
  const byOffset = new Map([...holds].map(([name, hold]) => [hold.offset, { name, hold }]));
  const ends = [...holds].flatMap(([variable, hold]): Finding[] =>
    hold.kind === "open-reader"
      ? [{ offset: hold.offset, manualStep: readerStep(hold.location, variable, keptAt) }]
      : [],
  );
  return [
    ...findings.map((finding) => {
      const end = byOffset.get(finding.offset);
      const { manualStep } = finding;
      return end === undefined || manualStep?.kind !== "variable-not-only-generator"
        ? finding
        : { ...finding, manualStep: { ...manualStep, keptAt: keptAt.get(end.name) ?? "" } };
    }),
    ...ends,
  ];
}

/** The step at an open reader of a held value. */
const readerStep = (location: string, variable: string, keptAt: ReadonlyMap<string, string>) =>
  ({ kind: "value-reader", location, variable, keptAt: keptAt.get(variable) ?? "" }) as const;
