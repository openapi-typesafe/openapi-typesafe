import { describe, expect, it } from "vitest";
import { parseCliArguments } from "../../../openapi-typesafe/src/cli/cli-arguments.js";
import {
  ALIASES,
  BOOLEAN_FLAGS,
  STRING_FLAGS,
} from "../../../openapi-typesafe/src/cli/cli-flag-names.js";
import type { FlagRefusal } from "../../src/domain/refused-flag-step.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";

/**
 * The flags that openapi-typescript 7 took and openapi-typesafe refuses. The generator's own
 * reader of the command line is the judge, so a flag that it gains or loses fails here.
 */

const refusals = (text: string) =>
  migrateCommandLines(text, "gen.sh").manualSteps.flatMap((step) =>
    step.kind === "refused-flag" ? [{ flag: step.flag, reason: step.reason }] : [],
  );
const flagsOf = (argv: string) => refusals(`npx openapi-typescript ${argv}`);

const REFUSED = "CLI_FLAG_INVALID";
/** Whether a run gets a step for that error; `--check` with no output is another one. */
const isReported = (argv: string): boolean =>
  flagsOf(argv).some(({ reason }) => reason.kind !== "check-without-output");

/** Whether the command line of openapi-typesafe refuses a flag of these words. */
function isRefusedByGenerator(words: readonly string[]): boolean {
  try {
    parseCliArguments(words);
    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === REFUSED;
  }
}

const LONG_NAMES = [...new Set([...BOOLEAN_FLAGS, ...STRING_FLAGS, "version"])];
const LETTERS = Object.values(ALIASES).flat();
const NAMES = [
  ...LONG_NAMES.flatMap((name) => [`--${name}`, `--no-${name}`]),
  ...LETTERS.flatMap((letter) => [`-${letter}`, `--${letter}`, `--no-${letter}`]),
];
const VALUES = ["", "=", "=1", "=yes", "=True", "=true=1", "=true", "=false"];
const GROUPS = [
  "-t5",
  "-ct",
  "-to",
  "-tc",
  "-ot",
  "-oout.ts",
  "-to./a.ts",
  "-xo",
  "-xt=yes",
  "-tt=1",
];

describe("refusedFlags and the command line of openapi-typesafe", () => {
  it.each(NAMES)("refusedFlags refuses the values of %s that the generator refuses", (name) => {
    const words = VALUES.map((value) => `${name}${value}`);
    const refused = words.filter((word) => isReported(`a.yaml ${word} x.ts`));

    expect(refused).toEqual(words.filter((word) => isRefusedByGenerator([word, "x.ts"])));
  });

  it.each(GROUPS)("refusedFlags refuses the group %s where the generator does", (group) => {
    expect(isReported(`a.yaml ${group} x.ts`)).toBe(isRefusedByGenerator([group, "x.ts"]));
  });
});

const reasonOf = (argv: string): (readonly [string, FlagRefusal["kind"]])[] =>
  flagsOf(argv).map(({ flag, reason }) => [flag, reason.kind]);

describe("migrateCommandLines and flags that the new generator refuses", () => {
  it.each<readonly [string, string, FlagRefusal["kind"]]>([
    ["a.yaml --enum=1 -o x.ts", "--enum=1", "boolean-value"],
    ["a.yaml --enum= -o x.ts", "--enum=", "boolean-value"],
    ["a.yaml --export-type=type -o x.ts", "--export-type=type", "boolean-value"],
    ["a.yaml -t=yes -o x.ts", "-t=yes", "boolean-value"],
    ["a.yaml --enum='a b' -o x.ts", "--enum=a b", "boolean-value"],
    ["a.yaml --no-enum=true -o x.ts", "--no-enum=true", "negated-with-value"],
    ["a.yaml --no-output", "--no-output", "negated-value-flag"],
    ["-ct redocly.yaml -o x.ts", "-ct", "letter-after-value-flag"],
    ["a.yaml -oout.ts", "-oout.ts", "letter-after-value-flag"],
    ["a.yaml -o ''", "-o", "empty-location"],
    ["a.yaml --output= --enum", "--output=", "empty-location"],
    ["a.yaml -o --enum", "-o", "empty-location"],
    ["a.yaml --redoc ''", "--redoc", "empty-location"],
    ["a.yaml --check", "--check", "check-without-output"],
    ["--check --enum a.yaml", "--check", "check-without-output"],
    ["specs/*.yaml --check", "--check", "check-without-output"],
  ])("migrateCommandLines of %s gives a step at %s", (argv, flag, kind) => {
    expect(reasonOf(argv)).toEqual([[flag, kind]]);
  });

  it.each([
    "a.yaml --enum -o x.ts",
    "a.yaml --enum=false --default-non-nullable=true -o x.ts",
    // A template may write `true` there.
    "a.yaml --enum=@ENUM@ -o x.ts",
    "a.yaml --enum=__ENUM__ -o x.ts",
    // Another spelling of an old flag has a step of its own.
    "a.yaml --immutable-types=1 -it=yes -o x.ts",
    "a.yaml --silent=yes -o x.ts",
    // Both generators read a negative number as a value.
    "a.yaml -o -5",
    "a.yaml -o -.5 --check",
    // openapi-typesafe leaves the unknown flag out, so `-o` gets the file.
    "a.yaml -o --silent x.ts",
    "a.yaml -o -x x.ts",
    "a.yaml -o '' -o x.ts",
    // A caller may add the file.
    "a.yaml -o",
    "a.yaml --check -o",
    "a.yaml --check -o x.ts",
    "a.yaml --check --output=x.ts",
    'a.yaml --check -o "$OUT"',
    'a.yaml --check "$@"',
    "a.yaml --check $FLAGS",
    "a.yaml --check=false",
    "a.yaml --check false",
    "a.yaml --check --no-check",
    // Without a schema the APIs of redocly.yaml give the outputs.
    "--check",
    "--check -c redocly.yaml",
    "a.yaml -o -- x.ts",
  ])("migrateCommandLines of %s gives no step", (argv) => {
    expect(flagsOf(argv)).toEqual([]);
  });

  it("migrateCommandLines names each flag of a variable that holds several", () => {
    const text = 'F="--enum=1 --alphabetize=no"\nnpx openapi-typescript a.yaml $F -o x.ts\n';

    expect(refusals(text).map(({ flag }) => flag)).toEqual(["--enum=1", "--alphabetize=no"]);
  });

  it("migrateCommandLines checks each value that a variable may have", () => {
    const text = [
      'if test -n "$CI"; then F=--enum=1; else F=--enum; fi',
      'npx openapi-typescript a.yaml "$F" --check',
    ].join("\n");

    expect(refusals(text).filter(({ flag }) => flag === "--enum")).toEqual([]);
  });

  it("migrateCommandLines gives the step at a run that keeps its version too", () => {
    expect(refusals("npx openapi-typescript@7 a.yaml --enum=1 -o x.ts")).toHaveLength(1);
  });
});
