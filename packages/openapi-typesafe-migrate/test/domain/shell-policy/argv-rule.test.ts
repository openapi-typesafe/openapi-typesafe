import { describe, expect, it } from "vitest";
import { isSafeText } from "../../../src/domain/shell-policy/argv-roles.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { seededRandom } from "../../support/seeded-random.js";

/**
 * The argv rule of ADR-048 (stage c), as a property over generated argv: every word after the
 * generator has a role (an option, known or not; the value of a known option; the spec; safe
 * text), or the command keeps its name. Each generated argv is read twice: as it is, which the
 * rule renames, and with one word added that the rule gives no role, which it never renames.
 */

const SEED = 48;
const RUNS = 400;
const MAX_WORDS = 5;
const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const DOLLAR = "$";

/** Words with a role wherever they stand, each with its value where it takes one. */
const OPTIONS: readonly (readonly string[])[] = [
  ["--immutable"],
  ["-t"],
  ["--alphabetize"],
  ["--no-alphabetize"],
  ["-it"],
  // Options the tables do not know, plain text and no old flag: proven harmless.
  ["--silent"],
  ["--dts"],
  ["--tsconfig", "tsconfig.json"],
  ["-o", "out.ts"],
  ["--output", `"${DOLLAR}OUT"`],
  [`--output=${DOLLAR}{OUT}`],
  ["-h", `"${DOLLAR}HEADER"`],
  ["--redocly", "redocly.yaml"],
];

/** Free words after the spec with a role: safe text, such as paths, URLs and plain words. */
const PATHS = [
  "b.yaml",
  "./api/c.json",
  "src/types.ts",
  "https://example.com/api.json",
  "x",
  "true",
];

/** Words that have no role after the spec: odd text, placeholders, open or many words. */
const NO_ROLE = [
  "%FLAGS%",
  "@FLAGS@",
  "__FLAGS__",
  "{1}",
  `${DOLLAR}X`,
  `"${DOLLAR}X"`,
  `${DOLLAR}(cat flags)`,
  "`cat flags`",
  `"${DOLLAR}{args[@]}"`,
  `${DOLLAR}{F}t`,
  `-${DOLLAR}F`,
  `${DOLLAR}[variables.f]`,
];

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] as T;

/** An argv the rule renames: options, the spec, then options and plain paths. */
function provenArgv(random: () => number): string[] {
  const count = Math.floor(random() * MAX_WORDS);
  const before = Array.from({ length: count }, () => pick(random, OPTIONS)).flat();
  const after = Array.from({ length: count }, () =>
    random() < 0.5 ? pick(random, OPTIONS) : [pick(random, PATHS)],
  ).flat();
  return [...before, "a.yaml", ...after];
}

/** The argv with a word of no role at a place after the spec, between whole words. */
function refusedArgv(random: () => number, argv: readonly string[]): string[] {
  const spec = argv.indexOf("a.yaml");
  const places = argv.flatMap((_word, index) =>
    index > spec && !isValueAt(argv, index) ? [index] : [],
  );
  const at = pick(random, [...places, argv.length]);
  return [...argv.slice(0, at), pick(random, NO_ROLE), ...argv.slice(at)];
}

/** Whether a word is the value of the option before it, which a word must not split off. */
const isValueAt = (argv: readonly string[], index: number): boolean =>
  OPTIONS.some((option) => option.length === 2 && option[0] === argv[index - 1]);

/** Whether the migration renames the generator of a script. */
const isRenamed = (argv: readonly string[]): boolean => {
  const text = `${OLD_NAME} ${argv.join(" ")}\n`;
  return scriptFindings(text, String).edits.some((edit) => edit.text === NEW_NAME);
};

describe("the argv rule", () => {
  it("renames every generated argv whose words all have a role", () => {
    const random = seededRandom(SEED);
    const argvs = Array.from({ length: RUNS }, () => provenArgv(random));

    expect(argvs.filter((argv) => !isRenamed(argv))).toEqual([]);
  });

  it("never renames a generated argv with a word the rule does not classify", () => {
    const random = seededRandom(SEED);
    const argvs = Array.from({ length: RUNS }, () => refusedArgv(random, provenArgv(random)));

    expect(argvs.filter(isRenamed)).toEqual([]);
  });

  it("renames an open spec that is the one free word, and refuses one with another", () => {
    expect(isRenamed([`"${DOLLAR}SPEC"`, "-o", "out.ts", "-it"])).toBe(true);
    expect(isRenamed([`${DOLLAR}SPEC`, "--silent"])).toBe(true);
    expect(isRenamed([`${DOLLAR}FLAGS`, "a.yaml"])).toBe(false);
    expect(isRenamed(["a.yaml", `${DOLLAR}FLAGS`])).toBe(false);
    expect(isRenamed([`"${DOLLAR}{args[@]}"`])).toBe(false);
  });

  it("proves safe text after an unknown option or a boolean, and refuses a placeholder", () => {
    expect(isRenamed(["a.yaml", "--prettier-config", ".prettierrc"])).toBe(true);
    expect(isRenamed(["a.yaml", "--path-params-as-type", "true"])).toBe(true);
    expect(isRenamed(["a.yaml", "--export-type", "type"])).toBe(true);
    expect(isRenamed(["a.yaml", "--path-params-as-type", "%F%"])).toBe(false);
  });
});

/** The placeholders of the design review, which another tool fills before the shell runs. */
const REVIEW_PLACEHOLDERS = [
  "%F%",
  "%FLAGS%",
  "@FLAGS@",
  "__FLAGS__",
  "_F",
  "F_",
  "{% if immutable %}-it{% endif %}",
  "{%if immutable%}-it{%endif%}",
  `${DOLLAR}[variables.flags]`,
  "{{ .Values.flag }}",
  "{{.Values.flag}}",
  `${DOLLAR}${DOLLAR}F`,
  `${DOLLAR}{{ matrix.f }}`,
  "<%= flags %>",
  "#{flags}",
  "{1}",
];
/** The marks that template tools put around a name, for generated placeholders. */
const MARKS: readonly (readonly [string, string])[] = [
  ["%", "%"],
  ["@", "@"],
  ["__", "__"],
  ["{%", "%}"],
  [`${DOLLAR}[`, "]"],
  ["{{", "}}"],
  [`${DOLLAR}(`, ")"],
  ["<%=", "%>"],
  ["#{", "}"],
];
const NAMES = ["F", "FLAGS", "flags", "x.yaml", "api/a.json"];

describe("isSafeText", () => {
  it("fits no placeholder of the design review", () => {
    expect(REVIEW_PLACEHOLDERS.filter(isSafeText)).toEqual([]);
  });

  it("fits no generated placeholder: safe names in the marks of a template tool", () => {
    const random = seededRandom(SEED);
    const placeholders = Array.from({ length: RUNS }, () => {
      const [open, close] = pick(random, MARKS);
      return `${pick(random, PATHS)}${open}${pick(random, NAMES)}${close}`;
    });

    expect(placeholders.filter(isSafeText)).toEqual([]);
  });

  it("fits paths, URLs and plain words", () => {
    expect(
      ["true", "type", "my_api.yaml", "../a.yaml", "https://x.dev/a.json"].every(isSafeText),
    ).toBe(true);
  });
});
