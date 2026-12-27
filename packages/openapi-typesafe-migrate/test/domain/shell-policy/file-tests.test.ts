import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { applyTextEdits } from "../../../src/domain/text-edits.js";

/**
 * Rule (a) of round 29: the operand of a file test (`test`, `[`, `[[` with -e -f -x -d -s -r
 * -L, also negated) is renamed where the new package publishes the same file, so the test checks
 * the file that the renamed run needs; any other operand that names the old package is kept
 * with a step.
 */

const migrated = (script: string) => {
  const found = scriptFindings(script, () => "gen.sh");
  return {
    text: applyTextEdits(script, found.edits),
    steps: found.manualSteps.map((step) => step.kind),
  };
};

const RUN = "node_modules/.bin/openapi-typescript a.yaml -o x.ts";
const NEW_RUN = "node_modules/.bin/openapi-typesafe a.yaml -o x.ts";

describe("file tests of the generator's bin", () => {
  it.each(["-e", "-f", "-x", "-s", "-r", "-L", "-d"])(
    "[ %s bin ] is renamed with the run",
    (op) => {
      const { text, steps } = migrated(
        `[ ${op} node_modules/.bin/openapi-typescript ] && ${RUN}\n`,
      );

      expect(text).toBe(`[ ${op} node_modules/.bin/openapi-typesafe ] && ${NEW_RUN}\n`);
      expect(steps).toEqual([]);
    },
  );

  it.each([
    ["test -x node_modules/.bin/openapi-typescript", "test -x node_modules/.bin/openapi-typesafe"],
    [
      "[ ! -x node_modules/.bin/openapi-typescript ]",
      "[ ! -x node_modules/.bin/openapi-typesafe ]",
    ],
    [
      '[[ ! -x "$DIR/node_modules/.bin/openapi-typescript" ]]',
      '[[ ! -x "$DIR/node_modules/.bin/openapi-typesafe" ]]',
    ],
  ])("%s is renamed", (test, renamed) => {
    const { text, steps } = migrated(`if ${test}; then exit 1; fi\n${RUN}\n`);

    expect(text).toBe(`if ${renamed}; then exit 1; fi\n${NEW_RUN}\n`);
    expect(steps).toEqual([]);
  });
});

describe("file tests of the generator's package folder", () => {
  it.each([
    ["node_modules/openapi-typescript", "node_modules/openapi-typesafe"],
    ["node_modules/openapi-typescript/", "node_modules/openapi-typesafe/"],
    ["node_modules/openapi-typescript/package.json", "node_modules/openapi-typesafe/package.json"],
    ["node_modules/openapi-typescript/bin/cli.js", "node_modules/openapi-typesafe/bin/cli.js"],
    [
      '"$F/node_modules/openapi-typescript/package.json"',
      '"$F/node_modules/openapi-typesafe/package.json"',
    ],
  ])("[ -f %s ] names a file the new package publishes: renamed", (path, renamed) => {
    const { text, steps } = migrated(`[ -f ${path} ] || npm i -D openapi-typescript\n`);

    expect(text).toBe(`[ -f ${renamed} ] || npm i -D openapi-typesafe\n`);
    expect(steps).toEqual([]);
  });

  it("a file the new package does not publish keeps its name, with a step", () => {
    const script = "[ -f node_modules/openapi-typescript/dist/index.js ] && exit 0\n";

    const { text, steps } = migrated(script);

    expect(text).toBe(script);
    expect(steps).toEqual(["old-package-file"]);
  });
});

describe("file tests that keep their operand", () => {
  it.each([
    ["a path outside node_modules", "test -x /opt/tools/bin/openapi-typescript"],
    [
      "a name with an expansion in its last segment",
      "[ -x node_modules/.bin/openapi-typescript$S ]",
    ],
    ["a bare name in the folder", "[ -f openapi-typescript ]"],
  ])("%s gets a step", (_, test) => {
    const script = `${test} && exit 0\n`;

    const { text, steps } = migrated(script);

    expect(text).toBe(script);
    expect(steps).toEqual(["old-name-in-command"]);
  });

  it("an operand of no file operator is no file test", () => {
    const script = '[ "$X" = node_modules/.bin/openapi-typescript ] && exit 0\n';

    expect(migrated(script).text).toBe(script);
  });
});
