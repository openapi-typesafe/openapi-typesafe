import { assertNever } from "../domain/assert-never.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { lineList } from "./also-lines.js";
import { composeStepMessage } from "./container-step-messages.js";
import { flagStepMessage, isFlagStep, keptFlagsNote } from "./flag-step-messages.js";
import { guardedRunMessage } from "./guarded-run-messages.js";
import { oldNameNote } from "./kept-name-messages.js";
import { keptPackageMessage, UNKNOWN_VERSION } from "./kept-package-messages.js";
import { UNCERTAIN_MAKE_TEXT_NOTES } from "./uncertain-make-notes.js";
import { namedWord } from "./written-pieces-text.js";

/** The user-facing text of the manual steps found in commands (CODING_PRINCIPLES 7.8). */

const PINNED_NOTE = "runs a pinned openapi-typescript@<version>: change it to openapi-typesafe";
const OLD_FILE_NOTE =
  "is a file of openapi-typescript, which is no longer installed: run openapi-typesafe instead";
const IGNORED_FILE_NOTE =
  "a Makefile includes this file, which the project does not list (git ignores it), so the tool " +
  "did not migrate it or use the values it sets, and kept the flags after a variable it may " +
  "set: migrate it by hand, then rename the flags where the generator runs";
const LEFT_NAME_NOTE =
  "the migration removes that package, and the tool did not rename it here (it does not read " +
  "this file, or could not read the name as a command): where this runs it, change it to " +
  "openapi-typesafe and rename its old flags";
const SCRIPT_NOT_SHELL_NOTE =
  "so the tool does not read it as commands: migrate the old package names in it by hand";
const COMMAND_STRING_NOTE = "a string runs openapi-typescript, so it was kept; change it to";
const SHARED_CONTAINER_TEXT_NOTE =
  "is shared by containers that run different programs (through a YAML anchor or a Compose " +
  "extends), so it was kept: where it runs the generator, rename";
const INCLUDED_TEXT_DIFFERS_NOTE =
  "read this line with different values (it may run openapi-typescript in one and another " +
  "program in another), so it was kept: where it runs the generator, rename";
const COMMAND_LINE_IN_ITEM_NOTE =
  "a list item holds a whole command line, which no shell splits in exec form, so it was kept: " +
  "where a shell runs it, rename";
const REFERENCE_NOT_READ_NOTE =
  "runs the commands of a node that the tool cannot read (another file may hold it), so they " +
  "were not migrated: migrate the old package names in them by hand";
const UNLISTED_FILE_TEXT_NOTE =
  "a Makefile includes this file and runs the generator with words of it, but the project " +
  "does not list it (git ignores it), so the tool did not edit it: rename";

/** The steps that keep a text which some of its readers run as the generator, with renames. */
type RenameStep = Extract<
  ManualStep,
  {
    kind:
      | "shared-container-text"
      | "included-text-differs"
      | "command-line-in-item"
      | "unlisted-file-text"
      | "unlisted-file-text";
  }
>;

/** Why a rename step's text was kept. */
function keptReason(step: RenameStep): string {
  switch (step.kind) {
    case "shared-container-text":
      return `the text ${SHARED_CONTAINER_TEXT_NOTE}`;
    case "included-text-differs":
      return `the Makefiles ${step.readers.join(", ")} ${INCLUDED_TEXT_DIFFERS_NOTE}`;
    case "command-line-in-item":
      return COMMAND_LINE_IN_ITEM_NOTE;
    case "unlisted-file-text":
      return UNLISTED_FILE_TEXT_NOTE;
    default:
      return assertNever(step);
  }
}

/** The other lines of a document a step stands for: ` (and in code at lines 12, 40)`. */
const alsoLinesText = (step: { readonly alsoLines?: readonly number[] }): string =>
  step.alsoLines === undefined || step.alsoLines.length === 0
    ? ""
    : ` (and in code at ${lineList(step.alsoLines)})`;

/** An old name that no step covers, with the other lines of its document. */
const leftNameMessage = (step: {
  readonly location: string;
  readonly word: string;
  readonly alsoLines?: readonly number[];
}): string =>
  `${step.location}: still names "${step.word}"${alsoLinesText(step)}; ${LEFT_NAME_NOTE}`;

/** A step about an old package name or file that the tool left as it is. */
function oldNameStepMessage(
  step: Extract<
    ManualStep,
    {
      kind:
        | "old-package-file"
        | "old-name-in-command"
        | "ignored-file-names-package"
        | "old-name-left"
        | "guarded-run-kept";
    }
  >,
): string {
  switch (step.kind) {
    case "guarded-run-kept":
      return guardedRunMessage(step);
    case "old-package-file":
      return `${step.location}: ${step.path} ${OLD_FILE_NOTE}${keptFlagsNote(step.flags)}`;
    case "old-name-in-command":
      return `${step.location}: ${namedWord(step)} ${oldNameNote(step)}`;
    case "ignored-file-names-package":
      return `${step.location}: names "${step.word}"; ${IGNORED_FILE_NOTE}`;
    case "old-name-left":
      return leftNameMessage(step);
    default:
      return assertNever(step);
  }
}

function renameStepMessage(
  step: RenameStep | Extract<ManualStep, { kind: "uncertain-make-text" }>,
): string {
  if (step.kind === "uncertain-make-text") {
    return uncertainMakeTextMessage(step);
  }
  const renames = step.renames.map(({ from, to }) => `${from} to ${to}`).join(", ");
  return `${step.location}: ${keptReason(step)} ${renames}`;
}

/** A step for make text whose role the tool does not know: the words quoted, then why. */
function uncertainMakeTextMessage(
  step: Extract<ManualStep, { kind: "uncertain-make-text" }>,
): string {
  const words = step.renames.map(({ from }) => `"${from}"`).join(", ");
  const renames = step.renames.map(({ from, to }) => `${from} to ${to}`).join(", ");
  const note = UNCERTAIN_MAKE_TEXT_NOTES[step.cause];
  // A line too large to paste may find no word to rename: the step names the line alone.
  return step.renames.length === 0
    ? `${step.location}: ${note}`
    : `${step.location}: ${words}: ${note} ${renames}`;
}

/** The message of a command written as text: a pinned version, or a string that runs it. */
function commandTextMessage(
  step: Extract<ManualStep, { kind: "versioned-command" | "command-string" }>,
): string {
  return step.kind === "versioned-command"
    ? `${step.location} ${PINNED_NOTE}@${step.newVersion ?? UNKNOWN_VERSION}` +
        keptFlagsNote(step.flags)
    : `line ${step.line}: ${COMMAND_STRING_NOTE} "${step.to}"`;
}

/** The message of commands the tool does not read: another program's, or an unread node's. */
function unreadCommandsMessage(
  step: Extract<ManualStep, { kind: "script-not-shell" | "reference-not-read" }>,
): string {
  return step.kind === "script-not-shell"
    ? `${step.location}: the script runs with ${step.shell}, ${SCRIPT_NOT_SHELL_NOTE}`
    : `${step.location}: ${step.reference} ${REFERENCE_NOT_READ_NOTE}`;
}

/** The manual steps found in commands: scripts, shell files, CI files and command strings. */
type CommandStep = Extract<
  ManualStep,
  {
    kind:
      | "versioned-command"
      | "flags-in-variable"
      | "variable-not-only-generator"
      | "value-reader"
      | "caller-arguments"
      | "outside-make-value"
      | "build-argument"
      | "pinned-package"
      | "removed-package-kept"
      | "old-package-file"
      | "old-name-in-command"
      | "ignored-file-names-package"
      | "old-name-left"
      | "split-flag"
      | "old-flag-left"
      | "removed-option"
      | "refused-flag"
      | "extra-schema"
      | "shared-container-text"
      | "included-text-differs"
      | "command-line-in-item"
      | "unlisted-file-text"
      | "uncertain-make-text"
      | "container-not-known"
      | "compose-include-not-read"
      | "compose-service-conflict"
      | "script-not-shell"
      | "reference-not-read"
      | "command-string"
      | "guarded-run-kept";
  }
>;

const COMMAND_STEP_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  "versioned-command",
  "flags-in-variable",
  "variable-not-only-generator",
  "value-reader",
  "caller-arguments",
  "outside-make-value",
  "build-argument",
  "pinned-package",
  "removed-package-kept",
  "old-package-file",
  "old-name-in-command",
  "ignored-file-names-package",
  "old-name-left",
  "split-flag",
  "old-flag-left",
  "removed-option",
  "refused-flag",
  "extra-schema",
  "shared-container-text",
  "included-text-differs",
  "command-line-in-item",
  "unlisted-file-text",
  "uncertain-make-text",
  "container-not-known",
  "compose-include-not-read",
  "compose-service-conflict",
  "script-not-shell",
  "reference-not-read",
  "command-string",
  "guarded-run-kept",
]);

export const isCommandStep = (step: ManualStep): step is CommandStep =>
  COMMAND_STEP_KINDS.has(step.kind);

export function commandStepMessage(step: CommandStep): string {
  if (isFlagStep(step)) {
    return flagStepMessage(step);
  }
  switch (step.kind) {
    case "versioned-command":
    case "command-string":
      return commandTextMessage(step);
    case "pinned-package":
    case "removed-package-kept":
      return keptPackageMessage(step);
    case "old-package-file":
    case "old-name-in-command":
    case "ignored-file-names-package":
    case "old-name-left":
    case "guarded-run-kept":
      return oldNameStepMessage(step);
    case "shared-container-text":
    case "included-text-differs":
    case "command-line-in-item":
    case "unlisted-file-text":
    case "uncertain-make-text":
      return renameStepMessage(step);
    case "container-not-known":
    case "compose-include-not-read":
    case "compose-service-conflict":
      return composeStepMessage(step);
    case "script-not-shell":
    case "reference-not-read":
      return unreadCommandsMessage(step);
    default:
      return assertNever(step);
  }
}
