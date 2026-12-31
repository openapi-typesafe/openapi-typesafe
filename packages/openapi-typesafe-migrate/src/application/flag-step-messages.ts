import { assertNever } from "../domain/assert-never.js";
import type { OpenEdge } from "../domain/closed-set.js";
import type { ExtraSchemaStep } from "../domain/extra-schema-step.js";
import type { RemovedOptionReplacement } from "../domain/generator-options.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { FLAG_RENAMES, LONG_OPTION_RENAMES } from "../domain/package-names.js";
import type { VariableFlagStep } from "../domain/variable-flag-steps.js";
import { refusedFlagMessage } from "./refused-flag-message.js";
import { splitFlagNote } from "./written-pieces-text.js";

/** The messages of the steps about old flags that the tool kept where they are written. */

const FLAGS_IN_VARIABLE_NOTE =
  "holds old flags of the generator and may serve other commands, so it was kept: rename";
const NOT_ONLY_GENERATOR_NOTE =
  "may run openapi-typescript or another program (set elsewhere in the file, in another " +
  "step or outside it), so the flags after it were kept; where it runs the generator, rename";
const CALLER_ARGUMENTS_NOTE =
  "args from the caller reach the generator here (a script, a function, a make call, a just " +
  "recipe, an alias or an image's entrypoint passes them on), so the tool did not rename them: " +
  "where the caller writes them, rename";
const KEPT_AT_NOTE = "so the tool kept the generator's name with them at";
const VALUE_KEPT_AT_NOTE = "so the tool kept the name in its value at";
/** A program that gets a kept value in its environment (ADR-048, stage e). */
const VALUE_READER_NOTE =
  "in its environment, which names openapi-typescript, and the tool cannot see how this program " +
  "uses it, so it kept the value: migrate the value and this use together, at";
/** A run of an image whose entrypoint gives its words to the generator (twenty-fourth review). */
const IMAGE_RUN_NOTE =
  "passes these args to the generator through the image's entrypoint; the tool keeps a run's " +
  "args as written, so rename here";
const IMAGE_RUN_UNKNOWN_NOTE =
  "passes args the tool cannot read (or with options it does not know) to the generator through " +
  "the image's entrypoint: where they hold an old flag (such as -it), rename it to its new name";
/** The end of every step at open callers: what to do where an unseen word is an old flag. */
const RENAME_UNSEEN = "where one of them is an old flag (such as -it), rename it to its new name";
/** One sentence for each edge the tool cannot see past (closed-set.ts). */
const OPEN_EDGE_NOTES: Readonly<Record<OpenEdge, string>> = {
  "no-visible-caller":
    "args from callers the tool cannot see reach the generator here: where a caller passes an " +
    "old flag (such as -it), rename it to its new name",
  "unread-site":
    "is run with args the tool did not read (quoted args, a build rule's args, the input of " +
    `xargs), and they reach the generator: ${RENAME_UNSEEN}`,
  "open-words": `args that the shell computes reach the generator here: ${RENAME_UNSEEN}`,
  "dynamic-call":
    "args reach the generator here from a call that the tool cannot tie to this body (the " +
    `function is defined more than once): ${RENAME_UNSEEN}`,
};

const OUTSIDE_MAKE_VALUE_NOTE =
  "(on make's command line, in MAKEFLAGS or in the environment with -e), so the tool kept the " +
  "generator flags that follow those values in that file: where such a value runs the generator, " +
  "rename them there";
const ANY_NAMES = "values it may give any variable";
const BUILD_ARGUMENT_NOTE =
  "(build arguments) were migrated with their defaults; a build that sets them " +
  "(docker build --build-arg, Compose build.args) runs its own values with the migrated " +
  "text, so check each such value: where it names openapi-typescript, rename it to " +
  "openapi-typesafe";
const BUILD_ARGUMENT_FLAGS_NOTE =
  "and rename the old flags in it; where it runs another program, that program now gets the " +
  "renamed flags, so give it its own. Renamed:";
/** A long option of the old generator left in a text (ADR-048, "Fail closed", accounting). */
const OLD_FLAG_LEFT_NOTE =
  "of openapi-typescript, which openapi-typesafe does not read under that name; where it is " +
  "passed to the generator, rename it to";
/** A spelling of an old flag that openapi-typescript 7 did not act on (package-names.ts). */
const IGNORED_SPELLING_NOTE =
  "is a spelling of an old flag that openapi-typescript 7 ignored (it acted only on the exact " +
  "word; version 6 read it as the flag), and openapi-typesafe stops with an error at it: remove " +
  "it to keep the output of version 7, or write";
const IGNORED_SPELLING_END = "to act as version 6 did";
/**
 * `-it=true`, `-ap=true`: version 7 read the letters as short flags. Only these letters had a
 * meaning there (its yargs aliases, rounds/r28/v7-parse.mjs); any other letter did nothing.
 */
const V7_SHORT_FLAGS: ReadonlyMap<string, string> = new Map([
  ["t", "--export-type"],
  ["c", "--redocly"],
  ["o", "--output"],
]);
const SHORT_GROUP_START = "is read by openapi-typescript 7 as short flags";
const SHORT_GROUP_END =
  "and openapi-typesafe stops with an error at it: write the flags you mean, such as";
const SHORT_FLAG_DOES_NOTHING = "does nothing";
const VALUE_SEPARATOR = "=";
const SHORT_FLAG_RE = /^-[A-Za-z]/;
const SHORT_FLAG_PREFIX = "-";

/** A spelling of an old flag in a list of renames, which version 7 did not act on (above). */
const IGNORED_FLAG_NOTE =
  "which openapi-typescript 7 ignored: remove it to keep the output of version 7, or write";
const SHORT_GROUP_FLAG_NOTE = "which openapi-typescript 7 read as short flags";
const SHORT_GROUP_FLAG_END = "write the flags you mean, such as";

/** The flag a spelling names, without a value after `=` (`--redoc=r.yaml` names `--redoc`). */
function flagName(flag: string): string {
  const separator = flag.indexOf(VALUE_SEPARATOR);
  return separator < 0 ? flag : flag.slice(0, separator);
}

/** The new name of an old flag or long option, by the name a spelling of it gives. */
const newSpelling = (name: string): string =>
  LONG_OPTION_RENAMES.get(name) ?? FLAG_RENAMES.get(name) ?? name;

/** What version 7 read each letter of a short group as (`-t is --export-type, -i does nothing`). */
function shortGroupMeaning(name: string): string {
  const letters = [...name.slice(SHORT_FLAG_PREFIX.length)];
  return letters
    .map((letter) => {
      const meaning = V7_SHORT_FLAGS.get(letter);
      const flag = `${SHORT_FLAG_PREFIX}${letter}`;
      return meaning === undefined ? `${flag} ${SHORT_FLAG_DOES_NOTHING}` : `${flag} is ${meaning}`;
    })
    .join(", ");
}

/**
 * The step at an old flag left in a final text: an exact old flag, which every old version acted
 * on, is renamed by hand; another spelling (`--immutableTypes`, `--redoc=r.yaml`, `-it=true`)
 * did nothing in version 7, so the step says so and gives both ways.
 */
function oldFlagLeftMessage(location: string, flag: string): string {
  if (FLAG_RENAMES.has(flag)) {
    return `${location}: still names ${flag} ${OLD_FLAG_LEFT_NOTE} ${FLAG_RENAMES.get(flag)}`;
  }
  const name = flagName(flag);
  const renamed = newSpelling(name);
  if (SHORT_FLAG_RE.test(flag)) {
    const meaning = shortGroupMeaning(name);
    return `${location}: ${flag} ${SHORT_GROUP_START} (${meaning}), ${SHORT_GROUP_END} ${renamed}`;
  }
  return `${location}: ${flag} ${IGNORED_SPELLING_NOTE} ${renamed} ${IGNORED_SPELLING_END}`;
}

/** An option of openapi-typescript 6 that openapi-typesafe removed (generator-options.ts). */
const REMOVED_OPTION_NOTE =
  "is an option of openapi-typescript 6 that openapi-typesafe does not have; the new generator " +
  "ignores it, reads a word after it as a schema, and stops at a second schema:";
/** What replaces each removed option, in the words of a step. */
const REPLACEMENT_NOTES: Readonly<Record<RemovedOptionReplacement, string>> = {
  "redocly-headers":
    "set the request headers of a remote schema in redocly.yaml (resolve.http.headers) " +
    "and remove the option",
  none: "nothing replaces it; remove the option",
};

/** What openapi-typesafe does with a word that openapi-typescript 7 did not read as a schema. */
const EXTRA_SCHEMA_NOTE = "openapi-typesafe reads it as a schema, so the command fails:";
const SCHEMA_LIST_NOTE = "or list the schemas under apis in redocly.yaml";

/** The step at a word that openapi-typesafe reads as one schema too many. */
function extraSchemaMessage({ location, word, reason }: ExtraSchemaStep): string {
  switch (reason.kind) {
    case "value-of-unknown-option":
      return (
        `${location}: ${word} was the value of ${reason.option}, an option that openapi-typesafe ` +
        `does not have; ${EXTRA_SCHEMA_NOTE} remove ${reason.option} and ${word}`
      );
    case "schema-after-unknown-option":
      return (
        `${location}: ${word} was the value of ${reason.option}, an option that openapi-typesafe ` +
        `does not have; openapi-typesafe reads it as the schema: where it is the schema, remove ` +
        `only ${reason.option}, else remove both`
      );
    case "value-of-boolean-option":
      return (
        `${location}: openapi-typescript 7 took ${word} as the value of ${reason.option}, which ` +
        `needs none; ${EXTRA_SCHEMA_NOTE} remove ${word}`
      );
    case "second-schema":
      return (
        `${location}: ${word} is a second schema, which openapi-typescript 7 ignored; ` +
        `openapi-typesafe takes one, so the command fails: remove ${word}, ${SCHEMA_LIST_NOTE}`
      );
    case "list-of-schemas":
      return (
        `${location}: ${word} may give more than one schema; openapi-typescript 7 read the first ` +
        `and ignored the others, openapi-typesafe takes one and fails: where it gives several, ` +
        `name the one to use, ${SCHEMA_LIST_NOTE}`
      );
    default:
      return assertNever(reason);
  }
}

type FlagStep =
  | VariableFlagStep
  | Extract<
      ManualStep,
      { kind: "split-flag" | "old-flag-left" | "removed-option" | "refused-flag" | "extra-schema" }
    >;

const FLAG_STEP_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  "removed-option",
  "refused-flag",
  "extra-schema",
  "flags-in-variable",
  "variable-not-only-generator",
  "value-reader",
  "caller-arguments",
  "outside-make-value",
  "build-argument",
  "split-flag",
  "old-flag-left",
]);

export const isFlagStep = (step: ManualStep): step is FlagStep => FLAG_STEP_KINDS.has(step.kind);

/**
 * `-it to --immutable, …`: each old flag with its new name. Only the exact word of a flag has
 * one (package-names.ts); another spelling (`--redoc=r.yaml`, `-it=true`) did not act as the
 * flag in version 7, so it gets what version 7 did with it and both ways, as at its own step.
 */
export const flagRenames = (flags: readonly string[]): string => flags.map(flagRename).join(", ");

/** The end of a step at a kept program: the old flags after it, which change with it. */
export const keptFlagsNote = (flags: readonly string[] | undefined): string =>
  flags === undefined || flags.length === 0 ? "" : `, and rename ${flagRenames(flags)}`;

/** One old flag of `flagRenames` (above). */
function flagRename(flag: string): string {
  const exact = FLAG_RENAMES.get(flag);
  if (exact !== undefined) {
    return `${flag} to ${exact}`;
  }
  const name = flagName(flag);
  const renamed = newSpelling(name);
  if (SHORT_FLAG_RE.test(flag)) {
    const meaning = shortGroupMeaning(name);
    return `${flag} (${SHORT_GROUP_FLAG_NOTE}: ${meaning}; ${SHORT_GROUP_FLAG_END} ${renamed})`;
  }
  return `${flag} (${IGNORED_FLAG_NOTE} ${renamed} ${IGNORED_SPELLING_END})`;
}

/** A step about the old flags a caller passes: at a run of an image, or where they arrive. */
function callerArgumentsMessage(step: Extract<VariableFlagStep, { kind: "caller-arguments" }>) {
  const isImageRun = step.isImageRun === true;
  if (step.flags.length === 0) {
    // A step with no flags seen comes only from open callers; a closed set with none gives none.
    const edge = step.edge ?? "open-words";
    return `${step.location}: ${isImageRun ? IMAGE_RUN_UNKNOWN_NOTE : OPEN_EDGE_NOTES[edge]}`;
  }
  const note = isImageRun ? IMAGE_RUN_NOTE : CALLER_ARGUMENTS_NOTE;
  return `${step.location}: ${note} ${flagRenames(step.flags)}${keptAtNote(step.keptAt)}`;
}

/** Where the generator's name was kept with this caller's flags, so both change together. */
const keptAtNote = (keptAt: string | undefined): string =>
  keptAt === undefined ? "" : ` (${KEPT_AT_NOTE} ${keptAt}: rename both together)`;

/** A step about the old flags that a variable holds, that follow it, or that a caller passes. */
function variableFlagsMessage(step: VariableFlagStep): string {
  if (step.kind === "caller-arguments") {
    return callerArgumentsMessage(step);
  }
  if (step.kind === "build-argument") {
    const base = `${step.location}: ${step.names.join(", ")} ${BUILD_ARGUMENT_NOTE}`;
    return step.flags.length === 0
      ? base
      : `${base} ${BUILD_ARGUMENT_FLAGS_NOTE} ${flagRenames(step.flags)}`;
  }
  if (step.kind === "outside-make-value") {
    const names = step.names.length === 0 ? ANY_NAMES : step.names.join(", ");
    return `${step.location}: sets ${names} of ${step.makefile} ${OUTSIDE_MAKE_VALUE_NOTE}`;
  }
  if (step.kind === "value-reader") {
    return `${step.location}: gets ${step.variable} ${VALUE_READER_NOTE} ${step.keptAt}`;
  }
  const note = step.kind === "flags-in-variable" ? FLAGS_IN_VARIABLE_NOTE : NOT_ONLY_GENERATOR_NOTE;
  const kept = step.kind === "flags-in-variable" ? undefined : step.keptAt;
  const flags = flagRenames(step.flags);
  return `${step.location}: ${step.variable} ${note} ${flags}${valueKeptNote(kept)}`;
}

/** Where the value that a command with kept flags runs was kept, so both change together. */
const valueKeptNote = (keptAt: string | undefined): string =>
  keptAt === undefined ? "" : ` (${VALUE_KEPT_AT_NOTE} ${keptAt}: rename both together)`;

/** A step about old flags the tool kept: in a variable, or split by quotes. */
export function flagStepMessage(step: FlagStep): string {
  if (step.kind === "removed-option") {
    const replacement = REPLACEMENT_NOTES[step.replacement];
    return `${step.location}: ${step.option} ${REMOVED_OPTION_NOTE} ${replacement}`;
  }
  if (step.kind === "refused-flag") {
    return refusedFlagMessage(step);
  }
  if (step.kind === "extra-schema") {
    return extraSchemaMessage(step);
  }
  if (step.kind === "old-flag-left") {
    return oldFlagLeftMessage(step.location, step.flag);
  }
  return step.kind === "split-flag"
    ? `${step.location}: ${step.flag} ${splitFlagNote(step.pieces)} ${flagRenames([step.flag])}`
    : variableFlagsMessage(step);
}
