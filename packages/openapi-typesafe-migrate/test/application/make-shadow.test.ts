import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import type { CommandMigration } from "../../src/domain/command-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { placeFindings, splitPlaceFindings } from "../../src/domain/makefile-reading.js";
import { bash5For } from "../support/bash-oracle.js";
import { recordedProjects } from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { MAKE_FALSE_POSITIVE_RULE } from "../support/intended-differences.js";
import { type FuzzCase, type FuzzKind, fuzzCases } from "../support/shell-fuzz.js";
import {
  brokenProperties,
  type Oracle,
  oraclePrograms,
  type ToolResult,
} from "../support/shell-fuzz-oracle.js";

/**
 * The shadow gate of ADR-048 step 4: the recipes of a Makefile read as embedded scripts
 * (`placeFindings`) against the old split reader (`splitPlaceFindings`), on the fuzz recipes and
 * on the recorded fixture Makefiles. Every fuzz decision that changes is explained by a rule,
 * and the new one breaks no property that bash and GNU make check. A fixture Makefile may not
 * change at all.
 */

const SHADOW_SEEDS = [19, 1414, 4444, 5555];
const SHADOW_COUNT = 250;
const SHADOW_KINDS: readonly FuzzKind[] = ["recipe", "oneshell"];
const SHADOW_TIMEOUT_MS = 600_000;
const MAKEFILE_RE = /(?:^|\/)(?:GNUmakefile|[Mm]akefile)$|\.mk$/;

const oldMigrator = makefileMigrator(NO_CALLED_MAKEFILES, splitPlaceFindings);
const newMigrator = makefileMigrator(NO_CALLED_MAKEFILES, placeFindings);

/** A decision as the fuzz oracle reads it, from a migration of the case's text. */
const resultOf = (text: string, migration: CommandMigration): ToolResult => ({
  isRenamed: migration.text !== text,
  words: migration.manualSteps.flatMap((step) =>
    step.kind === "old-name-in-command" ? [step.word] : [],
  ),
  stepCount: migration.manualSteps.length,
});

const decisionOf = ({ isRenamed, stepCount }: ToolResult): string =>
  isRenamed ? "renamed" : stepCount > 0 ? "reported" : "nothing";

/** How much a decision does: a rename more than a step, a step more than nothing. */
const WEIGHT: Readonly<Record<string, number>> = { nothing: 0, reported: 1, renamed: 2 };
const GENERATOR_HALF_RE = /openapi-|typescript/;
const EXPANSION_RE = /\$|`/;
const GLUE_RULE =
  "ADR-048: recipes use the shared policy, so a name glued to an expansion gets a step";
const MAKE_RENAME_RULE =
  "ADR-048: the recipe runs the generator as GNU make shows, so it is renamed";
const CASE_RULE = "ADR-048: the structure scan reads case patterns, so their ) closes no $(";
/** A `case` in a command substitution, as a recipe writes it: `$$(case x in x) …;; esac)`. */
const CASE_IN_SUBSTITUTION_RE = /\$\$\(\s*case\s/;
const OLD_MISS_RULE = "ADR-048: the old reader broke a property that make and bash check";
const UNEXPLAINED = "UNEXPLAINED";
const GENERATOR = "openapi-typescript";

/**
 * The rule of one changed decision, or UNEXPLAINED. A decision that does less must be confirmed
 * by GNU make: it runs no plain generator there (a silent miss of one glued to a marker is a
 * broken property). A new rename is one make shows. A new step names a word that glues an
 * expansion to a half of the name, which make or the shell may fill. Any change is explained
 * where the old reader lost a case pattern, or broke a property that the oracle checks.
 */
function changeRule(fuzz: FuzzCase, old: ToolResult, now: ToolResult, programs?: string[]) {
  const [was, is] = [decisionOf(old), decisionOf(now)];
  if (CASE_IN_SUBSTITUTION_RE.test(fuzz.text)) {
    return CASE_RULE;
  }
  if (programs !== undefined && brokenProperties(fuzz, programs, old).length > 0) {
    return OLD_MISS_RULE;
  }
  if ((WEIGHT[is] ?? 0) < (WEIGHT[was] ?? 0)) {
    return programs !== undefined && !programs.some((program) => basename(program) === GENERATOR)
      ? MAKE_FALSE_POSITIVE_RULE
      : UNEXPLAINED;
  }
  if (is === "renamed") {
    return MAKE_RENAME_RULE;
  }
  const added = now.words.filter((word) => !old.words.includes(word));
  return added.length > 0 &&
    added.every((word) => EXPANSION_RE.test(word) && GENERATOR_HALF_RE.test(word))
    ? GLUE_RULE
    : UNEXPLAINED;
}

/** The label of a fuzz case whose decision changes against the rule, or undefined. */
function changeLabel(fuzz: FuzzCase, oracle: Oracle): string | undefined {
  const old = resultOf(fuzz.text, oldMigrator.migrate(fuzz.text, fuzz.path));
  const now = resultOf(fuzz.text, newMigrator.migrate(fuzz.text, fuzz.path));
  if (decisionOf(old) === decisionOf(now)) {
    return undefined;
  }
  const programs = oraclePrograms(fuzz, oracle);
  const broken = brokenProperties(fuzz, programs ?? [], now)[0];
  const rule = changeRule(fuzz, old, now, programs);
  const change = `${decisionOf(old)}->${decisionOf(now)}`;
  return broken !== undefined || rule === UNEXPLAINED
    ? `${change}: ${broken ?? rule} ${JSON.stringify(now.words)}`
    : undefined;
}

describe("the make recipe scripts against the old reader, in shadow mode", () => {
  it(
    "explain each changed decision of a fuzz recipe, and make and bash accept it",
    (context) => {
      const oracle = { bash: bash5For(context), make: makeFor(context) };
      const labels = SHADOW_SEEDS.flatMap((seed) =>
        SHADOW_KINDS.flatMap((kind) =>
          fuzzCases(kind, seed, SHADOW_COUNT).flatMap((fuzz, index) => {
            const label = changeLabel(fuzz, oracle);
            return label === undefined ? [] : [`${kind} ${seed}#${index} ${label}`];
          }),
        ),
      );

      expect(labels).toEqual([]);
    },
    SHADOW_TIMEOUT_MS,
  );

  it("leave every decision on a recorded fixture Makefile as it was", () => {
    const changes = recordedProjects().flatMap((project, index) =>
      Object.entries(project.files)
        .filter(([path]) => MAKEFILE_RE.test(path))
        .flatMap(([path, text]) => {
          const old = decisionOf(resultOf(text, oldMigrator.migrate(text, path)));
          const now = decisionOf(resultOf(text, newMigrator.migrate(text, path)));
          return old === now ? [] : [`${index} ${path}: ${old}->${now}`];
        }),
    );

    expect(changes).toEqual([]);
  });
});
