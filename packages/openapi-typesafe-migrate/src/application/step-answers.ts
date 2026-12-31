import type { ManualStep, WordRename } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * What a manual step answers for at the lines it covers (ADR-048, "Fail closed", accounting): the
 * old package names and the old flags it names, and no other. A step about something else on the
 * same line (a word read as a schema, an option with no successor) must not hide a name or a flag
 * that is left there. Every kind of step has its rule here, so a new kind does not compile until
 * its rule is written.
 */

/** An old package name or an old flag of the generator left in a text. */
export interface LeftWord {
  readonly kind: "name" | "flag";
  readonly word: string;
}

/** The words of one kind a step answers for: those it lists, or any at its lines. */
export type AnsweredWords = readonly string[] | "any";

export interface StepAnswers {
  readonly names: AnsweredWords;
  readonly flags: AnsweredWords;
}

/** The step of a kind. */
export type StepOf<K, S = ManualStep> = S extends { readonly kind: infer Kinds }
  ? K extends Kinds
    ? S
    : never
  : never;
type AnswerRules = {
  readonly [K in ManualStep["kind"]]: (step: StepOf<K>) => StepAnswers;
};

const FLAG_VALUE_MARK = "=";

const nothing = (): StepAnswers => ({ names: [], flags: [] });
/** The step is about a text the tool did not read, or shows the whole command. */
const everything = (): StepAnswers => ({ names: "any", flags: "any" });
const names = (...named: readonly string[]): StepAnswers => ({ names: named, flags: [] });
/** The flags as the accounting looks for them: `--immutable-types` of `--immutable-types=true`. */
const bareFlags = (written: readonly string[]): string[] =>
  written.map((flag) => flag.split(FLAG_VALUE_MARK, 1)[0] ?? flag);
const flags = (written: readonly string[]): StepAnswers => ({
  names: [],
  flags: bareFlags(written),
});
/** The step is about flags the tool cannot see. */
const anyFlags = (): StepAnswers => ({ names: [], flags: "any" });
/** The step is about a path or a text that holds an old name. */
const anyName = (): StepAnswers => ({ names: "any", flags: [] });
/** The step says that the generator's name was kept, and which old flags with it. */
const keptGenerator = (kept: readonly string[]): StepAnswers => ({
  names: [GENERATOR_COMMAND],
  flags: bareFlags(kept),
});
/** The step lists each word to rename, names and flags alike. */
const renamed = (step: { readonly renames: readonly WordRename[] }): StepAnswers => {
  const words = step.renames.map(({ from }) => from);
  return { names: words, flags: words };
};
/** The step is at a field that no line of the text stands for. */
const field = nothing;

const oldName = (step: StepOf<"old-name-in-command">): StepAnswers =>
  keptGenerator([...(step.keptFlags ?? []), ...(step.calledWith?.flags ?? [])]);

const ANSWER_RULES: AnswerRules = {
  "entry-not-edited": field,
  "name-collision": field,
  "catalog-reference-kept": field,
  "catalog-entry-outside": field,
  "catalog-entry-missing": field,
  "catalog-entry-in-use": field,
  "peer-dependency-renamed": field,
  "spec-kept": field,
  "older-packages": field,
  "older-toolchain": field,
  "outer-manifest-declares": field,
  "local-package": field,
  "override-names-package": field,
  "setting-names-package": field,
  "old-package-patch": field,
  "import-map-not-editable": field,
  "old-peer-needed": field,
  "pattern-names-package": ({ name }) => names(name),
  "api-settings-apply": nothing,
  "config-names-package": (step) => names(...step.names),
  "versioned-command": (step) => keptGenerator(step.flags ?? []),
  "pinned-package": (step) => ({
    names: [step.name, ...(step.program === undefined ? [] : [step.program])],
    flags: bareFlags(step.flags ?? []),
  }),
  "removed-package-kept": ({ name }) => names(name),
  "old-package-file": (step) => ({ names: "any", flags: bareFlags(step.flags ?? []) }),
  "flags-in-variable": (step) => flags(step.flags),
  "variable-not-only-generator": (step) =>
    step.keptAt === undefined ? flags(step.flags) : keptGenerator(step.flags),
  "value-reader": () => names(GENERATOR_COMMAND),
  "caller-arguments": (step) =>
    step.keptAt === undefined ? flags(step.flags) : keptGenerator(step.flags),
  "outside-make-value": anyFlags,
  "build-argument": (step) => flags(step.flags),
  "guarded-run-kept": (step) => ({ names: "any", flags: bareFlags(step.flags ?? []) }),
  "old-name-in-command": oldName,
  "ignored-file-names-package": oldName,
  "old-name-left": oldName,
  "split-flag": ({ flag }) => flags([flag]),
  "old-flag-left": ({ flag }) => flags([flag]),
  "removed-option": nothing,
  "refused-flag": nothing,
  "extra-schema": nothing,
  "shared-container-text": renamed,
  "included-text-differs": renamed,
  "command-line-in-item": renamed,
  "unlisted-file-text": renamed,
  "uncertain-make-text": renamed,
  "container-not-known": renamed,
  "compose-include-not-read": nothing,
  "compose-service-conflict": nothing,
  "reference-not-read": nothing,
  "script-not-shell": everything,
  "command-string": everything,
  "config-unreadable": everything,
  "manifest-not-read": everything,
  "options-not-inspected": anyFlags,
  "options-spread-not-inspected": anyFlags,
  "deep-import": anyName,
  "cli-path-kept": (step) => ({ names: "any", flags: bareFlags(step.flags) }),
  "cli-path-open-words": anyFlags,
  "old-package-import": ({ name }) => names(name),
  "deep-target": anyName,
  "old-package-path": anyName,
  "dynamic-specifier": anyName,
  "string-names-package": anyName,
  "transform-not-rewritten": nothing,
  "legacy-callback": nothing,
  "package-not-declared": nothing,
};

/** What a step answers for (above). */
export function stepAnswers(step: ManualStep): StepAnswers {
  // The rule of a kind takes the step of that kind; the compiler cannot tie the two by a lookup.
  const rule = ANSWER_RULES[step.kind] as (one: ManualStep) => StepAnswers;
  return rule(step);
}
