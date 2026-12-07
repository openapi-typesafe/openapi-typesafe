import type { Finding } from "./argument-findings.js";
import { MigrationBugError } from "./migration-bug.js";
import type { Change, ManualStep } from "./migration-findings.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The one guard of every rename a shell finding makes (ADR-048): an edit replaces the Source
 * text over its span, so it is made only where that text is the token the policy matched, char
 * for char. A token the shell reads from other characters (`$'-i\x74'`, `open"api"…`) has no
 * place where it is written; whatever maps it to a span, the edit there would write the new name
 * over other text. Such a finding becomes the step that names the token, so a wrong span is a
 * step and never a corrupted file.
 */

/** A rename of a shell finding: the token its edit replaces, and the step if it cannot. */
interface Rename {
  readonly token: string;
  readonly step: (written: string) => ManualStep;
}

/** The rename that a change of a shell finding records, or undefined for any other change. */
function renameOf(change: Change): Rename | undefined {
  switch (change.kind) {
    case "flag-renamed":
      return {
        token: change.from,
        step: () => ({ kind: "split-flag", location: change.location, flag: change.from }),
      };
    case "package-name-renamed":
      return { token: change.from, step: (word) => oldNameStep(change.location, word) };
    case "command-renamed":
      return { token: GENERATOR_COMMAND, step: (word) => oldNameStep(change.location, word) };
    default:
      return undefined;
  }
}

const oldNameStep = (location: string, word: string): ManualStep => ({
  kind: "old-name-in-command",
  location,
  word,
});

/**
 * The finding as it may apply to `source`: a rename whose span holds other text than the token
 * it matched is the step that names the token where it is written.
 */
export function literalFinding(finding: Finding, source: string): Finding {
  const { edit, change, offset } = finding;
  if (edit === undefined) {
    return finding;
  }
  const rename = change === undefined ? undefined : renameOf(change);
  if (rename === undefined) {
    throw new MigrationBugError(`an edit at offset ${edit.start} renames no shell token`);
  }
  const written = source.slice(edit.start, edit.end);
  if (written === rename.token) {
    return finding;
  }
  return {
    offset,
    manualStep: rename.step(written),
    wordSpan: { start: edit.start, end: edit.end },
  };
}
