import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { explainCheckedChange } from "../support/checked-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { UNREADABLE_YAML_RULE } from "../support/intended-differences.js";
import { FUZZ_KINDS, type FuzzKind, fuzzCases } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { checkedProperties, decisionOf, toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The fuzz cases of the step 5 gate against rc.16 (seeds 19, 1414, 4444 and 5555, 60 cases a
 * kind): each one broke a fuzz property or changed rc.16's decision with no rule. The base of
 * step 5 (8007bf3f) decided each the same, so none is a regression of step 5; each is fixed in
 * the reader or keyed to the rule it follows, and bash or make checks the decision here.
 */

const COUNT = 60;
const LITERAL_DOLLAR =
  "ADR-048: quotes and escapes keep a $ literal, so no expansion is glued to the name";
const JOINED_NAME =
  "ADR-048: a name the shell joins from quoted or escaped pieces is read by its value: a step";
const SYNTAX_UNREAD =
  "ADR-048: bash runs nothing of a line with a syntax error, nor after it: Unread gets a step";
const VARIABLE_PROGRAM =
  "ADR-015: a program word that starts with a variable may run the generator: flags reported";

/** A case as the fuzz CLI makes it: the seed of a kind is the seed plus its place in FUZZ_KINDS. */
const caseAt = (kind: FuzzKind, seed: number, index: number) =>
  fuzzCases(kind, seed + FUZZ_KINDS.indexOf(kind), COUNT)[index];

describe("the fuzz cases of the step 5 gate", () => {
  it.for([
    // A here-document fed to `sh` takes the `\` off `\$(npm bin)`; cmd.exe reads it as a folder
    // separator, so the expansion is glued to the generator's name (ADR-015).
    ["ci", 4444, 31, "reported"],
    // The rest of the script after `echo ${V` is unread text; its Windows path keeps its `\`.
    ["ci", 5555, 51, "reported"],
    // Program words that glue a known make value to text that is no generator's name
    // (`$(MV)openapi_typescript$(strip $(MV))` with `MV := %mv%`): no program may be it.
    ["define", 19, 21, "nothing"],
    ["eval", 1414, 44, "nothing"],
    ["define", 5555, 28, "nothing"],
  ] as const)(
    "%s seed %i #%i keeps every property with %s",
    async ([kind, seed, index, now], context) => {
      const oracle = { bash: bash5For(context), make: makeFor(context) };
      const fuzz = caseAt(kind, seed, index);
      if (fuzz === undefined) {
        throw new Error(`no fuzz case ${kind} ${seed} #${index}`);
      }
      const tool = await toolResult(fuzz);

      const programs = oraclePrograms(fuzz, oracle) ?? [];

      expect([decisionOf(tool), checkedProperties(fuzz, programs, tool)]).toEqual([now, []]);
    },
  );

  it.for([
    // rc.16 renamed `'$(V)openapi-typescript'`, a name whose $ single quotes keep literal.
    ["dockerfile", 1414, 36, "renamed", "nothing", LITERAL_DOLLAR],
    // Names that quotes, escapes, a line continuation or `$'…'` split, which rc.16 missed.
    ["split", 4444, 20, "nothing", "reported", JOINED_NAME],
    ["split", 4444, 1, "nothing", "reported", JOINED_NAME],
    ["split", 5555, 16, "nothing", "reported", JOINED_NAME],
    // A pinned generator, joined: its step names no word.
    ["split", 5555, 45, "nothing", "reported", JOINED_NAME],
    ["split", 1414, 36, "nothing", "reported", SYNTAX_UNREAD],
    // Program words that start with a variable or a make function, after a launcher or in a
    // substitution, at each eval layer.
    ["define", 4444, 48, "nothing", "reported", VARIABLE_PROGRAM],
    // A workflow whose block scalar loses its indentation: no valid YAML, so nothing runs.
    ["ci", 19, 41, "nothing", "reported", UNREADABLE_YAML_RULE],
  ] as const)(
    "%s seed %i #%i: %s -> %s follows %s",
    async ([kind, seed, index, old, now, expected], context) => {
      const oracle = { bash: bash5For(context), make: makeFor(context) };
      const fuzz = caseAt(kind, seed, index);
      if (fuzz === undefined) {
        throw new Error(`no fuzz case ${kind} ${seed} #${index}`);
      }
      const tool = await toolResult(fuzz);
      const change = {
        ...fuzz,
        old,
        new: decisionOf(tool),
        oldWords: [],
        newWords: tool.words,
        projectText: fuzz.text,
        isOldRunEmpty: false,
      };

      const rule = await explainCheckedChange(change, { fuzz, oracle, tool });

      expect([change.new, rule]).toEqual([now, expected]);
    },
  );
});
