import { type Finding, type Locate, withoutValue } from "./argument-findings.js";
import type { PackageWord } from "./command-roles.js";
import type { InlineCode } from "./inline-code.js";
import { literalFinding } from "./literal-edits.js";
import type { Change, ManualStep } from "./migration-findings.js";
import { packageReference } from "./old-package-words.js";
import { otherProgramFindings } from "./other-programs.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import type { ShellWord } from "./shell-word-parts.js";
import type { TextEdit } from "./text-edits.js";
import { writtenSpan } from "./word-places.js";

export type { AppendedValue, Locate } from "./argument-findings.js";

/** One command line or script after the migration. */
export interface CommandMigration {
  readonly text: string;
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

const QUOTES: ReadonlySet<string> = new Set(["'", '"']);

/**
 * The edit that renames `name` at the end of a word (`x`, `"x"`, `npm:x`, `.bin/x`), before the
 * Windows `suffix` of a program (`x.cmd`), or undefined when the word is quoted in a way that
 * does not keep `name` in one piece, also where the file writes it (word-places.ts).
 */
function renameAtEnd(word: ShellWord, name: string, to: string, suffix = ""): TextEdit | undefined {
  const at = word.raw.lastIndexOf(name);
  const tail = word.raw.slice(at + name.length);
  // The suffix is taken from the word's value, which ends with it, so the tail starts with it.
  const quote = tail.slice(suffix.length);
  if (at === -1 || (quote !== "" && !QUOTES.has(quote))) {
    return undefined;
  }
  const span = writtenSpan(word, at, name.length);
  return span === undefined ? undefined : { ...span, text: to };
}

/**
 * A word of an install command or a `--package` option that names an original package. A
 * removal (`npm uninstall openapi-typescript`) is no install: renamed, it would remove the
 * successor, so its name is kept with a step (round 21).
 */
export function packageFindings(found: PackageWord, locate: Locate): Finding[] {
  const { name, isPinned } = packageReference(found.value);
  const to = PACKAGE_RENAMES.get(name);
  const offset = found.word.start;
  if (to === undefined) {
    return [];
  }
  const location = locate(offset);
  if (found.isRemoved === true) {
    return [{ offset, manualStep: { kind: "removed-package-kept", location, name } }];
  }
  if (isPinned) {
    return [{ offset, manualStep: { kind: "pinned-package", location, name } }];
  }
  const edit = renameAtEnd(found.word, name, to);
  const change: Change = { kind: "package-name-renamed", location, from: name, to };
  return edit === undefined ? [] : [{ offset, edit, change }];
}

/** Inline code (`python3 -c '…'`) that names an old package: code the tool does not read. */
export const inlineCodeFindings = ({ code, program }: InlineCode, locate: Locate): Finding[] =>
  otherProgramFindings([{ code: code.value, place: code.start, program: program.value }], locate);

/** The findings of a shell text as edits, without applying them. */
export interface ShellTextFindings {
  readonly edits: readonly TextEdit[];
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

/**
 * Each finding once. A place that two commands hold is read in both: the entrypoint of a
 * container that several commands (Dockerfile stages, YAML merge keys) are joined to gives the
 * same finding for each, which is one change of the text. A reading that sees the variable
 * whose value holds the command names it (`inValueOf`); that one is kept.
 */
function uniqueFindings(found: readonly Finding[]): Finding[] {
  const kept = new Map<string, Finding>();
  for (const finding of found) {
    // Which variable a reading saw the finding in (`held`) is no part of what it changes.
    const key = JSON.stringify({
      ...finding,
      held: undefined,
      change: withoutValue(finding.change),
    });
    const known = kept.get(key);
    if (known === undefined || (!hasValue(known) && hasValue(finding))) {
      kept.set(key, finding);
    }
  }
  return [...kept.values()];
}

const hasValue = ({ change }: Finding): boolean =>
  change !== undefined && "inValueOf" in change && change.inValueOf !== undefined;

/**
 * One step per word: a word that names an old package and is also the program of a variable
 * that may run another one (`$$(V)openapi-typescript -it` in eval text) gave two steps at one
 * place. The step that names the word as the Source writes it stays; the flags after it are on
 * the line it points to.
 */
function oneStepPerWord(found: readonly Finding[]): Finding[] {
  const named = new Set(
    found.flatMap((finding) =>
      finding.manualStep?.kind === OLD_NAME_STEP ? [finding.offset] : [],
    ),
  );
  const variables = found.flatMap(({ offset, manualStep }) =>
    manualStep?.kind === VARIABLE_STEP && !named.has(offset)
      ? [{ start: offset, end: offset + manualStep.variable.length }]
      : [],
  );
  // A word inside a variable's word that has a step of its own (a call nested past the depth
  // read, in a `$(if …)` the variable is) is named by the variable's step: one step per place.
  const isInVariable = ({ offset, manualStep }: Finding): boolean =>
    manualStep?.kind === OLD_NAME_STEP &&
    variables.some(({ start, end }) => start < offset && offset + manualStep.word.length <= end);
  return found.filter(
    (finding) =>
      (finding.manualStep?.kind !== VARIABLE_STEP || !named.has(finding.offset)) &&
      !isInVariable(finding),
  );
}

/**
 * One old-name step per place: a make value that a recipe pastes (pasted-values.ts) is read
 * alone and in the recipe, which may name its word in two ways; the first step stays.
 */
function oneOldNameStepPerPlace(found: readonly Finding[]): Finding[] {
  const named = new Set<number>();
  return found.filter(({ offset, manualStep }) => {
    if (manualStep?.kind !== OLD_NAME_STEP) {
      return true;
    }
    const isNew = !named.has(offset);
    named.add(offset);
    return isNew;
  });
}

const OLD_NAME_STEP = "old-name-in-command";
const VARIABLE_STEP = "variable-not-only-generator";

/**
 * Findings as the edits, changes and steps of `source`, in the order of their offsets. Each
 * rename passes the one guard of literal-edits.ts: it is made only where it is written.
 */
export function textFindings(found: readonly Finding[], source: string): ShellTextFindings {
  const literal = found.map((finding) => literalFinding(finding, source));
  const findings = oneOldNameStepPerPlace(oneStepPerWord(uniqueFindings(literal))).sort(
    (left, right) => left.offset - right.offset,
  );
  return {
    edits: findings.flatMap((finding) => (finding.edit === undefined ? [] : [finding.edit])),
    changes: findings.flatMap((finding) => (finding.change === undefined ? [] : [finding.change])),
    manualSteps: findings.flatMap((finding) =>
      finding.manualStep === undefined ? [] : [finding.manualStep],
    ),
  };
}
