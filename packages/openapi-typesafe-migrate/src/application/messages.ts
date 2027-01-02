import { assertNever } from "../domain/assert-never.js";
import type { Change } from "../domain/migration-findings.js";
import type { FileProblem } from "./ports.js";
import type { SkipReason } from "./skipped-paths.js";

/**
 * The user-facing text of the report (CODING_PRINCIPLES 7.8: kept apart from the logic); the
 * manual steps have their own module, manual-step-messages.ts.
 */

/** For a rename inside a variable's value: that the value text was rewritten, not a command. */
const valueNote = ({ inValueOf }: { readonly inValueOf?: string }): string =>
  inValueOf === undefined ? "" : ` (value of ${inValueOf} rewritten)`;

export function changeMessage(change: Change): string {
  switch (change.kind) {
    case "dependency-renamed":
      return `${change.field}: ${change.from} → ${change.to}@${change.spec}`;
    case "catalog-entry-renamed":
      return `${change.catalog}: ${change.from} → ${change.to}@${change.spec}`;
    case "import-renamed":
      return `${change.field}: "${change.from}" → "${change.to}" (${change.target})`;
    case "alias-renamed":
      return `${change.field}: ${change.name} → ${change.spec}`;
    case "command-renamed":
      return `${change.location}: openapi-typescript → openapi-typesafe${valueNote(change)}`;
    case "flag-renamed":
      return `${change.location}: ${change.from} → ${change.to}${valueNote(change)}`;
    case "package-name-renamed":
      return `${change.location}: ${change.from} → ${change.to}`;
    case "specifier-renamed":
      return `line ${change.line}: "${change.from}" → "${change.to}"`;
    case "transform-rewritten":
      return `line ${change.line}: transform returns type text; irCallbacks: true added`;
    case "declaration-removed":
      return `line ${change.line}: ${change.name} removed; only the old transform returns used it`;
    default:
      return assertNever(change);
  }
}

export const SKIPPED_HEADING = "Skipped (not migrated, not written):";

const UNFINISHED_WRITE_NOTE =
  "it is a temporary file of another run of this tool, which may still be going on (also on " +
  "another machine or in a container), so it was left: delete it when no other run is going on";

/** Why a file was left as it was, after its path in the "Skipped" section. */
export function skippedMessage(reason: SkipReason): string {
  switch (reason.kind) {
    case "outside-root":
      return "it leads outside the project folder (a link, or a path in the git index)";
    case "not-utf-8":
      return "it is not UTF-8 text, so it was not changed; check it by hand";
    case "io-error":
      return `it could not be read (${reason.code})`;
    case "unfinished-write":
      return UNFINISHED_WRITE_NOTE;
    case "migration-bug":
      return (
        `the tool could not migrate it (${reason.message}), a bug of the tool: it was not ` +
        "changed, so migrate it by hand, and please report the bug"
      );
    case "unlisted-too-large":
      return unlistedTooLargeMessage(reason.limitBytes);
    default:
      return assertNever(reason);
  }
}

const BYTES_PER_KIB = 1024;

/** Why an unlisted file a reader needs was not read: its size, past the limit in KiB. */
const unlistedTooLargeMessage = (limitBytes: number): string =>
  "the project does not list it (git ignores it), and it is larger than the tool reads " +
  `(${Math.floor(limitBytes / BYTES_PER_KIB)} KiB), so the values it sets were not read: ` +
  "a command that may read one has a step of its own; migrate the file by hand if it runs " +
  "the generator";

const PROJECT_FOLDER = ".";

/** The error code of a failed write, and what stood in its way. */
function ioProblemText(reason: Extract<FileProblem, { kind: "io-error" }>): string {
  const { code, blockedBy, folder } = reason;
  if (blockedBy !== undefined) {
    return `${code} at ${blockedBy}`;
  }
  if (folder === undefined) {
    return code;
  }
  const name = folder === PROJECT_FOLDER ? "the project folder" : `the folder ${folder}`;
  return `${code}: ${name} takes no new file`;
}

function writeProblemMessage(reason: FileProblem): string {
  switch (reason.kind) {
    case "outside-root":
      return "it leads outside the project folder";
    case "not-utf-8":
      return "its text is not UTF-8";
    case "io-error":
      return ioProblemText(reason);
    case "unfinished-write":
      return UNFINISHED_WRITE_NOTE;
    default:
      return assertNever(reason);
  }
}

/** The first line of the report's end when a write failed and the writing stopped. */
export const writeFailedMessage = (path: string, reason: FileProblem): string =>
  `Writing stopped: ${path} could not be written (${writeProblemMessage(reason)}).`;
export const WRITTEN_HEADING = "Written before it:";
export const NOT_WRITTEN_HEADING = "Not written (still as they were):";
export const NONE_WRITTEN = "Nothing was written before it.";

export const NEXT_STEPS: readonly string[] = [
  "Install: run your package manager's install, so the lockfile has the new packages.",
  "Regenerate your types, read the diff and commit it once: the file header names " +
    "openapi-typesafe now, so `--check` fails until you do. A type that got wider passes a type " +
    "check, so only the diff shows it.",
  "Run your type check and tests.",
];

const DRY_RUN_NOTE = "Dry run: nothing was written. Run again with --write to apply.";
const NOTHING_TO_APPLY_NOTE =
  "Dry run: the tool has no change to write; the manual steps above are left to you.";
/** The end of a dry run that found `changedCount` files to change. */
export const dryRunNote = (changedCount: number): string =>
  changedCount === 0 ? NOTHING_TO_APPLY_NOTE : DRY_RUN_NOTE;
/** The end of a write run where a bug of the tool skipped a file (project-writes.ts). */
export const HELD_NOTE =
  "Nothing was written: a bug of the tool stopped the migration of a skipped file above, and " +
  "the renames in the other files must change together with that file's own. Please report " +
  "the bug. The changes above are what the tool would write without it.";
const NOTHING_TO_WRITE_NOTE = "Nothing was written: no file had to change.";
/** The end of a write run that wrote `count` files. */
export const writtenNote = (count: number): string => {
  if (count === 0) {
    return NOTHING_TO_WRITE_NOTE;
  }
  return count === 1 ? "1 file was written." : `${count} files were written.`;
};
export const NOTHING_FOUND =
  "Nothing to migrate: no openapi-typescript, openapi-fetch, openapi-react-query " +
  "or openapi-typescript-helpers found.";
/** The end of a report whose only files with findings were skipped by a bug of the tool. */
export const NOTHING_ELSE_FOUND =
  "Nothing else to migrate: migrate the skipped files above by hand.";
