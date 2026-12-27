import type { Finding, Locate } from "./argument-findings.js";
import { namesOriginalPackage } from "./package-names.js";

/**
 * The `script-not-shell` rule, one for every front-end: code that a program other than a shell
 * runs (a Docker `SHELL ["python3", "-c"]`, a CI step `shell: python`, a just `set shell` or
 * `[script("python3")]`, a shebang for `python3`, inline `python3 -c '…'`) is code of that
 * language, which the tool does not read as commands. When it names an old package, one step
 * names its program at its place, and nothing in it is edited.
 */

/** Code that a program other than a shell runs: the code, where it is, and the program. */
export interface OtherProgramCode {
  readonly code: string;
  readonly place: number;
  readonly program: string;
}

/** One `script-not-shell` step for each piece of code that names an old package. */
export const otherProgramFindings = (
  pieces: readonly OtherProgramCode[],
  locate: Locate,
): Finding[] =>
  pieces
    .filter(({ code }) => namesOriginalPackage(code))
    .map(({ place, program }) => ({
      offset: place,
      manualStep: { kind: "script-not-shell", location: locate(place), shell: program },
    }));
