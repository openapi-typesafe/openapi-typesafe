import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { type LeftWord, stepAnswers } from "../../src/application/step-answers.js";
import { stepCoverage } from "../../src/application/step-coverage.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { migratedMakefile } from "../support/gnu-make.js";
import { STEP_SAMPLES } from "../support/step-samples.js";

/**
 * A step answers for the old names and flags it names, and hides nothing else that is left on the
 * lines it covers (the review of the 1.0 audit, M1: a step about a word read as a schema hid an
 * old flag two lines below it in the same CI step).
 */

const READERS = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const FILE = "gen.sh";
const LINE = 3;
const GENERATOR: LeftWord = { kind: "name", word: "openapi-typescript" };
const FETCH: LeftWord = { kind: "name", word: "openapi-fetch" };
const IMMUTABLE: LeftWord = { kind: "flag", word: "--immutable-types" };
const LEFT_WORDS = [GENERATOR, FETCH, IMMUTABLE];

/** The sample placed at LINE of FILE, wherever its kind names a place. */
const placed = (step: ManualStep): ManualStep =>
  ({
    ...step,
    ...("location" in step ? { location: `${FILE}:${LINE}` } : {}),
    ...("line" in step ? { line: LINE } : {}),
  }) as ManualStep;

/** The left words that a step hides on its line. */
function hiddenBy(step: ManualStep): string[] {
  const covers = stepCoverage(
    [{ path: FILE, text: "a\nb\nc\nd\n", steps: [placed(step)] }],
    READERS,
  );
  return LEFT_WORDS.filter((left) => covers(FILE, LINE, left)).map(({ word }) => word);
}

/** Every text that a step holds, however deep, so what it names can be told without its rule. */
const textsOf = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(textsOf)
      : [];

/** The kinds that are about a whole text or a value the tool did not read, not about words. */
const UNREAD_TEXT_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  ...(["config-unreadable", "manifest-not-read", "script-not-shell", "command-string"] as const),
  ...(["options-not-inspected", "options-spread-not-inspected"] as const),
  ...(["outside-make-value", "cli-path-open-words"] as const),
]);
/** The kinds that name the generator by what they are: its message does, the step holds no word. */
const GENERATOR_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  ...(["versioned-command", "value-reader", "cli-path-kept"] as const),
]);

describe("stepAnswers", () => {
  it("the samples hold every kind of step", () => {
    const kinds = new Set(STEP_SAMPLES.map(({ kind }) => kind));

    expect([...kinds].sort()).toMatchSnapshot();
  });

  it.each(STEP_SAMPLES.map((step) => [step.kind, step] as const))(
    "a step of kind %s answers for no word that it does not name",
    (kind, step) => {
      const { names, flags } = stepAnswers(step);
      const texts = textsOf(step);
      const isNamed = (word: string): boolean =>
        texts.some((text) => text.includes(word)) ||
        (word === GENERATOR.word && (GENERATOR_KINDS.has(kind) || "keptAt" in step));

      const listed = [names, flags].flatMap((words) => (words === "any" ? [] : words));
      expect(listed.filter((word) => !isNamed(word))).toEqual([]);
      if (!UNREAD_TEXT_KINDS.has(kind)) {
        expect(flags).not.toBe("any");
        expect(names !== "any" || texts.some((text) => text.includes("openapi-"))).toBe(true);
      }
    },
  );

  it.each([
    ["a word read as a schema", "extra-schema"],
    ["an option with no successor", "removed-option"],
    ["a transform", "transform-not-rewritten"],
    ["a callback", "legacy-callback"],
    ["a Compose include", "compose-include-not-read"],
    ["a Compose service", "compose-service-conflict"],
    ["a GitLab reference", "reference-not-read"],
    ["a package no manifest declares", "package-not-declared"],
  ])("a step about %s hides no old name and no old flag", (_, kind) => {
    const steps = STEP_SAMPLES.filter((step) => step.kind === kind);

    expect(steps).not.toEqual([]);
    expect(steps.flatMap(hiddenBy)).toEqual([]);
  });

  it("a kept name hides the flags it lists and no other", () => {
    const step: ManualStep = {
      kind: "old-name-in-command",
      location: "",
      word: GENERATOR.word,
      keptFlags: ["--immutable-types=true"],
    };

    expect(hiddenBy(step)).toEqual([GENERATOR.word, IMMUTABLE.word]);
    expect(hiddenBy({ ...step, keptFlags: ["-it"] })).toEqual([GENERATOR.word]);
  });

  it("a pinned package hides its own name, and the program and flags it lists", () => {
    const step: ManualStep = { kind: "pinned-package", location: "", name: FETCH.word };
    const launch = { program: GENERATOR.word, flags: ["--immutable-types=true"] };

    expect(hiddenBy(step)).toEqual([FETCH.word]);
    expect(hiddenBy({ ...step, ...launch })).toEqual(LEFT_WORDS.map(({ word }) => word));
  });

  it("a run kept with its test hides the flags it lists and no other", () => {
    const [step] = STEP_SAMPLES.filter(({ kind }) => kind === "guarded-run-kept");
    const guarded = step as Extract<ManualStep, { kind: "guarded-run-kept" }>;

    expect(hiddenBy(guarded)).not.toContain(IMMUTABLE.word);
    expect(hiddenBy({ ...guarded, flags: [IMMUTABLE.word] })).toContain(IMMUTABLE.word);
  });
});

describe("migrateProject and two findings on one line or in one item", () => {
  const stepsOf = async (files: Readonly<Record<string, string>>) =>
    (await migratedMakefile({ "package.json": "{}", ...files }, {})).allSteps.map(
      ({ kind, ...step }) => [kind, "location" in step ? step.location : undefined],
    );

  it("migrateProject names an old flag below a word read as a schema in one CI step", async () => {
    const run = [
      "npx openapi-typescript a.yaml --prettier-config x",
      "node gen.js --immutable-types",
    ];
    const ci = ["on: push", "jobs:", "  a:", "    runs-on: x", "    steps:", "      - run: |"];
    const text = [...ci, ...run.map((line) => `          ${line}`), ""].join("\n");

    expect(await stepsOf({ ".github/workflows/ci.yml": text })).toEqual([
      ["extra-schema", ".github/workflows/ci.yml:7"],
      ["old-flag-left", ".github/workflows/ci.yml:8"],
    ]);
  });

  it("migrateProject names an old name beside a word read as a schema on one line", async () => {
    const line =
      "npx openapi-typescript a.yaml b.yaml; for c in openapi-typescript; do ln -s $c; done\n";

    expect(await stepsOf({ "gen.sh": line })).toEqual([
      ["extra-schema", "gen.sh:1"],
      ["old-name-left", "gen.sh:1"],
    ]);
  });
});
