import type { UnseenValue } from "../domain/migration-findings.js";
import type { SearchPathChange } from "../domain/shell-policy/search-path.js";
import type { CallerFlags } from "../domain/variable-flag-steps.js";
import { flagRenames } from "./flag-step-messages.js";

/** The text of a step that kept an old name in a command (CODING_PRINCIPLES 7.8). */

const OLD_NAME_IN_COMMAND_NOTE =
  "names an old package where the tool cannot tell what runs it (a script name, an argument of " +
  "a program it does not know), so it was kept: migrate it by hand";
const KEPT_FLAGS_NOTE =
  "the flags after it were kept with it, so the old program gets no new flag: " +
  "with the name, rename";
const BLOCKED_NOTE =
  "cannot be renamed where it is written, so the new generator would get an old flag: " +
  "rename the name and the flags together, with";
const CALLED_WITH_NOTE =
  "where the tool does not rename them, so the new generator would get an old flag: rename " +
  "the name here and the flags there together, with";
const READ_BY_NOTE =
  "runs a program that gets this value in its environment, and the tool cannot see how it uses " +
  "it, so a value renamed alone could break or mix that use: migrate the value and its use " +
  "together";
const LOOKUP_NOTE =
  "was kept where the file looks the program up: the lookup and the runs that it finds or guards " +
  "belong together, so rename them together, with the old flags of each run";
const UNSEEN_FLAGS_NOTE = "may hold old flags that the tool cannot see";
const UNSEEN_VALUE_NOTES: Readonly<Record<UnseenValue, string>> = {
  unknown: "",
  "make-command-line-or-environment":
    " (make may take its value from its command line or the environment)",
  "npm-config-or-environment":
    " (npm takes its value from the config of package.json, which npm config or the " +
    "environment may replace)",
};
const UNSEEN_RENAME_NOTE =
  ", so the new generator could get one: rename the name together with the old flags it holds";
const HELD_FLAG_EXAMPLE = " (such as -it to --immutable)";
const SEARCH_PATH_NOTES: Readonly<Record<SearchPathChange, string>> = {
  wrapper:
    "adds a project folder that holds a file of this name, so the shell runs that file, not " +
    "the package: migrate the file and the command together",
  open:
    "adds a folder the tool cannot read, which may hold a file of this name that the shell " +
    "runs instead of the package: check it and migrate by hand",
};

/** Why a name was kept for a PATH change: before it, or before a use of its variable. */
const searchPathNote = (searchPath: SearchPathChange, pathUse: string | undefined): string =>
  pathUse === undefined
    ? `was kept: a PATH change before it ${SEARCH_PATH_NOTES[searchPath]}`
    : `was kept, with the flags of its uses: its variable runs as ${pathUse} after a PATH ` +
      `change that ${SEARCH_PATH_NOTES[searchPath]}`;

/** Why a name was kept for a caller that passes old flags (ADR-048, linked renames). */
const calledWithNote = ({ location, flags }: CallerFlags): string => {
  const passed = `${location} passes ${flags.join(", ")} to it`;
  return `was kept: ${passed}, ${CALLED_WITH_NOTE} ${flagRenames(flags)}`;
};

/** Why an old name was kept, and the flags kept with it. */
export function oldNameNote(step: {
  keptFlags?: readonly string[];
  blockedBy?: string;
  blockerValue?: UnseenValue;
  calledWith?: CallerFlags;
  readBy?: string;
  isLookup?: boolean;
  searchPath?: SearchPathChange;
  pathUse?: string;
}): string {
  if (step.calledWith !== undefined) {
    return `${calledWithNote(step.calledWith)}${keptFlagsNote(step)}`;
  }
  if (step.readBy !== undefined) {
    return `was kept: ${step.readBy} ${READ_BY_NOTE}${keptFlagsNote(step)}`;
  }
  if (step.isLookup === true) {
    return LOOKUP_NOTE;
  }
  if (step.searchPath !== undefined) {
    return searchPathNote(step.searchPath, step.pathUse);
  }
  if (step.blockedBy === undefined) {
    return `${OLD_NAME_IN_COMMAND_NOTE}${keptFlagsNote(step)}`;
  }
  return `was kept with its flags: ${step.blockedBy} after it ${blockedNote(step)}`;
}

/** Why a word kept the name: it may hold flags the tool cannot see, or it cannot be renamed. */
function blockedNote(step: { keptFlags?: readonly string[]; blockerValue?: UnseenValue }) {
  const kept = step.keptFlags ?? [];
  if (step.blockerValue === undefined && kept.length > 0) {
    return `${BLOCKED_NOTE} ${flagRenames(kept)}`;
  }
  const source = UNSEEN_VALUE_NOTES[step.blockerValue ?? "unknown"];
  const held = kept.length === 0 ? HELD_FLAG_EXAMPLE : `, and ${flagRenames(kept)}`;
  return `${UNSEEN_FLAGS_NOTE}${source}${UNSEEN_RENAME_NOTE}${held}`;
}

/** The flags kept with an old name, so the old generator gets no new flag. */
const keptFlagsNote = ({ keptFlags }: { keptFlags?: readonly string[] }): string =>
  keptFlags === undefined ? "" : `; ${KEPT_FLAGS_NOTE} ${flagRenames(keptFlags)}`;
