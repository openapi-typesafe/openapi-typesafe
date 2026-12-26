import type { Finding } from "../argument-findings.js";
import { namesOriginalPackage } from "../package-names.js";
import type { ShellWord } from "../shell-word-parts.js";

/**
 * Whether a launcher installs a pinned old package for its program (`npx -p
 * openapi-typescript@7 openapi-typescript`): the program is that version's, kept with its flags
 * as a pinned generator is, under the package's step (round 20).
 */
export const isPinnedLaunch = (packages: readonly Finding[]): boolean =>
  packages.some(({ manualStep }) => manualStep?.kind === "pinned-package");

/**
 * The package steps of a pinned launch, naming the old program it runs too: the tool renames
 * neither, since no version of the new package matches the pinned one (round 26, point 4).
 */
export function withPinnedProgram(packages: readonly Finding[], program: ShellWord): Finding[] {
  if (!namesOriginalPackage(program.value)) {
    return [...packages];
  }
  return packages.map((finding) =>
    finding.manualStep?.kind === "pinned-package"
      ? { ...finding, manualStep: { ...finding.manualStep, program: program.raw } }
      : finding,
  );
}
