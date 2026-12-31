import type { Finding, Locate } from "../argument-findings.js";
import { packageFindings } from "../command-migration.js";
import { commandRoles, type PackageWord } from "../command-roles.js";
import { inlineCode } from "../inline-code.js";
import { namesOriginalPackage } from "../package-names.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenSpanOf } from "../word-places.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import { mentionCount } from "./guarded-groups.js";
import type { KeptRun } from "./proven-rename.js";
import { type KnowledgeSources, knownFields, knownWord } from "./word-knowledge.js";

/**
 * A launch that installs the package of its program (`npx -p <package> <program>`): the two change
 * together or not at all, since one version's package holds no program of the other's name.
 */

/**
 * Whether a launcher installs a pinned old package for its program (`npx -p
 * openapi-typescript@7 openapi-typescript`): the program is that version's, kept with its flags
 * as a pinned generator is, under the package's step (round 20).
 */
export const isPinnedLaunch = (packages: readonly Finding[]): boolean =>
  packages.some(({ manualStep }) => manualStep?.kind === "pinned-package");

/**
 * The step of a package word whose variable holds a pinned old package (`P=openapi-typescript@7;
 * npx -p $P openapi-typescript`), so the launch is a pinned one too; none for any other word.
 */
export function heldPackageFindings(
  found: PackageWord,
  locate: Locate,
  sources: KnowledgeSources,
): Finding[] {
  const { word, value } = found;
  const option = word.value.length - value.length;
  const texts = knownFields(knownWord(word, sources))?.flat() ?? [];
  const steps = texts.map((text) =>
    packageFindings({ ...found, value: text.slice(option) }, locate),
  );
  return steps.find(isPinnedLaunch) ?? [];
}

/**
 * The findings of a launch whose program keeps the old name (flags the tool cannot see, a quoted
 * command line): its package, which is no pinned one, keeps the old name too, with a step. The code
 * that an interpreter runs (`node -e "…"`) is no program of the package.
 */
export function withKeptPackages(
  { words }: Invocation,
  findings: readonly Finding[],
  locate: Locate,
): readonly Finding[] {
  const { program: index, packages } = commandRoles(words);
  const program = words[index ?? -1];
  const isKept =
    program !== undefined &&
    mentionCount(program.value) > 0 &&
    inlineCode(words) === undefined &&
    !findings.some(({ offset, edit }) => offset === program.start && edit !== undefined);
  if (!isKept || packages.length === 0) {
    return findings;
  }
  const named = new Map(packages.map(({ word }) => [word.start, word]));
  return findings.flatMap((finding) => {
    const word = finding.edit === undefined ? undefined : named.get(finding.offset);
    return word === undefined ? [finding] : decisionFinding(OLD_NAME_STEP, word, locate);
  });
}

/** A pinned launch: its program word, and where its last word is. */
export interface PinnedLaunch {
  readonly program: ShellWord;
  /** The location of the launch's last word (Locate). */
  readonly lastLocation: string;
  /** What the words after the old generator need, where the launch runs it. */
  readonly run: KeptRun | undefined;
}

/**
 * The package steps of a pinned launch, naming the old program it runs too: the tool renames
 * neither, since no version of the new package matches the pinned one (round 26, point 4). The
 * step is about every word of the launch, so it covers the command to its last word (`through`),
 * which may be on a later line (`npx -p x@7 \` and `x spec` below it). It names the old flags
 * after the program; a word the new generator takes for a schema has a step of its own.
 */
export function withPinnedProgram(packages: readonly Finding[], launch: PinnedLaunch): Finding[] {
  const { program, lastLocation, run } = launch;
  const isOldProgram = namesOriginalPackage(program.value);
  const flags = run === undefined || run.flags.length === 0 ? {} : { flags: run.flags };
  const kept = packages.map((finding) => {
    const step = finding.manualStep;
    if (step?.kind !== "pinned-package") {
      return finding;
    }
    const through = lastLocation === step.location ? {} : { through: lastLocation };
    const named = isOldProgram ? { program: program.raw, ...flags } : {};
    const wordSpan = isOldProgram ? { wordSpan: writtenSpanOf(program) } : {};
    return { ...finding, ...wordSpan, manualStep: { ...step, ...named, ...through } };
  });
  return [...kept, ...(run?.findings ?? [])];
}
