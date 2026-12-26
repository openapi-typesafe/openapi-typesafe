import { describe, expect, it } from "vitest";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { mayNameGenerator } from "../../src/domain/package-names.js";
import { bash5For } from "../support/bash-oracle.js";
import { explainCheckedChange, ORACLE_REJECTS, oracleLabels } from "../support/checked-changes.js";
import {
  DUMP_COUNT,
  DUMP_SEED,
  fixtureChanges,
  fuzzChanges,
  recordedProjects,
} from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import {
  DECISION_RULE_NAMES,
  explainDecisionChange,
  MAKE_FALSE_POSITIVE_RULE,
  UNREAD_MAKEFILE_RULE,
  UNVERIFIED_CHANGE,
} from "../support/intended-differences.js";
import {
  caseKey,
  MAKE_FALSE_POSITIVES,
  MAKE_UNVERIFIED_GAINS,
} from "../support/make-oracle-cases.js";
import { caseFile, FUZZ_KINDS, fuzzCases } from "../support/shell-fuzz.js";
import { decisionOf, fileResult, toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The decision dumps of ADR-048 step 0: every decision of the tip that differs from rc.16, on the
 * recorded fixture projects and on the fuzz corpus, must be explained by a rule keyed to its
 * word or line, or be a known regression with a root cause and a step. A loss is never a rule.
 * Each rule and each known regression must explain one change at least (a regression whose
 * witness is a fuzz case stands for the fuzz corpus), and each regression must still show on its
 * witness, so a step that closes one removes its entry. With the oracles, a
 * rule never explains a change whose new decision bash or make rejects (checked-changes.ts).
 */
/** A lost report of fuzz seed 11000 (eval#1), where make and bash run no generator. */
const EVAL_11000 = [
  "MV := %mv%",
  "F = %f$(1)%",
  "define T",
  "gen:",
  "\tA=(x",
  `\tpnpm exec '"$$$$V"/openapi-typescript$$$\${V}' a.yaml -it`,
  "\tA=(x",
  "endef",
  "$(eval $(T))",
  "",
].join("\n");
const EVAL_11000_WORD = `'"$$$$V"/openapi-typescript$$$\${V}'`;
const fuzz = fuzzChanges();
const projects = recordedProjects();
const changes = [...fixtureChanges(projects), ...fuzz];
/**
 * The limit of the oracle checks of one fuzz corpus. Each change runs bash, or make and bash, in
 * a fresh folder: about 0.3 s on an idle core and up to 2 s on a loaded machine, and a corpus
 * holds about 20 changes, so a corpus takes up to about 40 s. The limit is a guard against a
 * hang, sized at three times that; one test per corpus keeps each run under it.
 */
const ORACLE_CHECKS_TIMEOUT_MS = 120_000;
const explained = changes.map((change) => ({
  where: `${change.kind ?? "fixture"}#${change.index} ${change.path}`,
  change: `${change.old} -> ${change.new}`,
  key: change.kind === undefined ? caseKey(change) : undefined,
  rule: explainDecisionChange(change),
}));

describe("the decisions that differ from rc.16", () => {
  it("are each explained by a rule or a known regression", () => {
    expect(explained.filter(({ rule }) => rule.startsWith("UNEXPLAINED"))).toEqual([]);
  });

  it.each(DECISION_RULE_NAMES)("need the rule %s", (rule) => {
    expect(explained.some((entry) => entry.rule === rule)).toBe(true);
  });

  it("call exactly the listed cases false positives of rc.16, each checked by make", () => {
    const keys = explained
      .filter(({ rule }) => rule === MAKE_FALSE_POSITIVE_RULE)
      .map(({ key }) => key);

    expect(new Set(keys)).toEqual(MAKE_FALSE_POSITIVES);
  });

  it("call exactly the listed gains on a file make stops on unverified", () => {
    const keys = explained.filter(({ rule }) => rule === UNVERIFIED_CHANGE).map(({ key }) => key);

    expect(new Set(keys)).toEqual(MAKE_UNVERIFIED_GAINS);
  });

  it("keep an unlisted lost report of a fixture a loss", () => {
    const change = {
      index: -1,
      path: "Makefile",
      old: "reported",
      new: "nothing",
      oldWords: [],
      newWords: [],
      text: "gen:\n\techo hi\n",
      projectText: "gen:\n\techo hi\n",
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toBe("UNEXPLAINED LOSS");
  });

  // The changes of fuzz seed 9300 against rc.16, each keyed to its rule.
  it.for([
    ["gen.sh", "nothing", [], 'eval eval "chronic npx "openapi-typescript" a.yaml -it"\n', /eval/],
    [
      "gen.sh",
      "nothing",
      ["openapi-fetch@1"],
      'echo "$(./node_modules/.bin/"\\$(V)"openapi-fetch@1 a.yaml -it)"\n',
      /keep a \$ literal/,
    ],
    [
      "Makefile",
      "nothing",
      [],
      "gen:\n\techo don't\n\tnpx openapi-fetch a.yaml -it\n",
      /one by one/,
    ],
    [
      "Makefile",
      "nothing",
      [],
      // The rule is keyed to the line of the step word, so the line writes the word it names.
      "define T\ngen:\n\tif true; then $$$${MV}openapi-typescript@1 a.yaml -it; fi\nendef\n",
      /a program word that starts with a variable/,
    ],
    // Fuzz seed 11000, eval#1: single quotes keep the `$` of a recipe line literal.
    ["Makefile", "nothing", [EVAL_11000_WORD], EVAL_11000, /keep a \$ literal/],
  ] as const)("explain %s %s -> %j by its rule", ([path, old, oldWords, text, rule]) => {
    const isLoss = oldWords.length > 0;
    const change = {
      path,
      old: isLoss ? "reported" : old,
      new: isLoss ? "nothing" : "reported",
      oldWords,
      newWords: isLoss ? [] : ["openapi-typescript"],
      text,
      projectText: text,
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toMatch(rule);
  });

  // Negative controls of the rule that quotes keep a `$` literal in a recipe: a `$` in double
  // quotes, one outside the recipe lines, and the same recipe in a file that is no Makefile.
  it.for([
    ["Makefile", EVAL_11000.replace(`'"$$$$V"/openapi-typescript$$$\${V}'`, '"openapi-$$V"')],
    ["Makefile", "X := 'openapi-$$V'\ngen:\n\tnpx openapi-typescript a.yaml\n"],
    ["justfile", EVAL_11000],
  ] as const)("keep the lost report of %s %j a loss", ([path, text]) => {
    const change = {
      path,
      old: "reported",
      new: "nothing",
      oldWords: ["openapi-typescript"],
      newWords: [],
      text,
      projectText: text,
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toBe("UNEXPLAINED LOSS");
  });

  // Negative controls: a quote in double quotes is a character, a define that no eval line
  // evaluates or whose inner define names no old package defines nothing new.
  it.for([
    'gen:\n\techo "it\'s"\n\tnpx openapi-fetch a.yaml -it\n',
    "gen:\n\tnpx openapi-fetch a.yaml -it # don't\n",
    "gen:\n\techo 'it'\n\tnpx openapi-fetch a.yaml -it\n",
    "define T\ndefine U\ngen:\n\tnpx openapi-typescript a.yaml\nendef\nendef\n",
    "define T\ndefine U\nx\nendef\nendef\ngen:\n\tnpx openapi-typescript a.yaml\n$(eval $(T))\n",
  ])("explain no gain of %j by a make rule", (text) => {
    const change = {
      path: "Makefile",
      old: "nothing",
      new: "reported",
      oldWords: [],
      newWords: ["openapi-typescript"],
      text,
      projectText: text,
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toBe("UNEXPLAINED");
  });

  // Negative controls of the keys: a step word on another line than the recipe whose program
  // starts with a variable, and a step without a word in a script whose joined name is not the
  // pinned generator it is about. Each rule reads the word or line of the step, not the file.
  it.for([
    ["Makefile", ["openapi-fetch"], "gen:\n\t$(MV)x a.yaml -it\n\tnpx openapi-fetch b.yaml\n"],
    ["gen.sh", [], "npx open''api-typescript a.yaml\nnpx openapi-typescript@1 b.yaml\n"],
  ] as const)("explain no gain of %s %j by the rule of another word", ([path, words, text]) => {
    const change = {
      path,
      old: "nothing",
      new: "reported",
      oldWords: [],
      newWords: words,
      text,
      projectText: text,
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toBe("UNEXPLAINED");
  });
});

// ADR-048, "Step 4 as built": a value from outside a Makefile may run the generator, and the
// reader reports the flags after it; but only files that name an old package are read (ADR-015),
// so a Makefile that names none, as in the quiet projects, gets no step.
describe("a Makefile that names no old package, with a value from outside", () => {
  const outsideValues = [
    "gen:\n\t$(GEN) a.yaml -it\n",
    "GEN ?= npx foo\ngen:\n\t$(GEN) a.yaml -it\n",
    "-include $(wildcard .env)\ngen:\n\t$(GEN) a.yaml -it\n",
    "include .env\ngen:\n\t$(GEN) a.yaml -it\n",
  ];
  const manifest = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

  it.each(outsideValues)("migrateMakefile reports the flags after the value in %j", (text) => {
    const steps = migrateMakefile(text, "Makefile").manualSteps;

    expect(steps.map((step) => step.kind)).toEqual(["variable-not-only-generator"]);
  });

  it.each(outsideValues)("migrateProject does not read the Makefile %j", async (text) => {
    const project = { files: { "package.json": manifest, Makefile: text }, unlisted: {} };

    const result = await fileResult(project, "Makefile");

    expect(decisionOf(result)).toBe("nothing");
  });

  it("explain only the lost reports of Makefiles that name no old package so", () => {
    const unread = changes.filter(
      (change) => explainDecisionChange(change) === UNREAD_MAKEFILE_RULE,
    );

    expect(unread.length).toBeGreaterThan(0);
    expect(unread.filter((change) => mayNameGenerator(change.text))).toEqual([]);
  });
});

describe("the decisions that differ from rc.16, against bash and GNU make", () => {
  const oracleOf = (context: Parameters<typeof bash5For>[0]) => ({
    bash: bash5For(context),
    make: makeFor(context),
  });

  it.for(FUZZ_KINDS)(
    "are never called intended in the %s corpus where the oracle rejects them",
    {
      timeout: ORACLE_CHECKS_TIMEOUT_MS,
    },
    async (kind, context) => {
      const oracle = oracleOf(context);

      const rules = await Promise.all(
        fuzz
          .filter((change) => change.kind === kind)
          .map(async (change) => ({
            where: `${change.kind}#${change.index}`,
            rule: await explainCheckedChange(change, { fuzz: change.fuzz, oracle }),
          })),
      );

      expect(rules.filter(({ rule }) => rule.startsWith(ORACLE_REJECTS))).toEqual([]);
    },
  );

  it("call a change ORACLE REJECTS where bash rejects it and no known miss explains it", async (context) => {
    const oracle = oracleOf(context);
    const generator = "npx openapi-typescript a.yaml -it";
    const fuzzCase = caseFile("just-shebang", { generator, noise: [] });
    const change = {
      kind: "just-shebang" as const,
      path: fuzzCase.path,
      old: "nothing",
      new: "reported",
      oldWords: [],
      newWords: [],
      text: fuzzCase.text,
      projectText: fuzzCase.text,
      isOldRunEmpty: false,
    };
    // A tool that leaves the file alone, though bash runs the generator: a silent miss.
    const tool = { isRenamed: false, words: [], stepCount: 0 };

    const rule = await explainCheckedChange(change, { fuzz: fuzzCase, oracle, tool });

    expect(explainDecisionChange(change)).toMatch(/^ADR-048: a just recipe with a shell shebang/);
    expect(rule).toMatch(/^ORACLE REJECTS: silent miss/);
  });

  // False renames of the old make reader, which bash and make show run nothing: the recipe
  // scripts of step 4 read a quote or an opener that nothing closes to the end of its script, so
  // they rename nothing (an Unread name may still get a step, ADR-048).
  it.for([
    ["oneshell", 24],
    ["nested", 50],
  ] as const)("leave %s#%i of the dumps unrenamed, as bash runs nothing", async ([kind, index]) => {
    const fuzz = fuzzCases(kind, DUMP_SEED + FUZZ_KINDS.indexOf(kind), DUMP_COUNT)[index];

    const tool = fuzz === undefined ? undefined : await toolResult(fuzz);

    expect(tool?.isRenamed).toBe(false);
  });

  it("leaves a .ONESHELL recipe with `echo don't` unrenamed, as make runs nothing", async (context) => {
    const oracle = oracleOf(context);
    const fuzz = caseFile("oneshell", {
      generator: "npx openapi-typescript a.yaml -it",
      noise: ["echo don't"],
    });
    const tool = await toolResult(fuzz);

    const labels = await oracleLabels({ fuzz, oracle, tool });

    // Nothing is renamed; the text still names the removed package, so it gets the old-name step
    // of round 21 (application/mention-accounting.ts).
    expect(decisionOf(tool)).toBe("reported");
    expect(labels).toEqual([]);
  });
});
