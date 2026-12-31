import type { Finding } from "../argument-findings.js";
import { namesOriginalPackage } from "../package-names.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenSpanOf } from "../word-places.js";
import type { KeptRun } from "./proven-rename.js";

/**
 * Whether a launcher installs a pinned old package for its program (`npx -p
 * openapi-typescript@7 openapi-typescript`): the program is that version's, kept with its flags
 * as a pinned generator is, under the package's step (round 20).
 */
export const isPinnedLaunch = (packages: readonly Finding[]): boolean =>
  packages.some(({ manualStep }) => manualStep?.kind === "pinned-package");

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
