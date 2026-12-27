import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { applyTextEdits } from "../../../src/domain/text-edits.js";

/**
 * Rule (b) of round 29: a test that names the generator in a way the tool cannot rename keeps
 * every run and install of the generator in its body, with a step at each that names the test.
 */

const migrated = (script: string) => {
  const found = scriptFindings(script, () => "gen.sh");
  return {
    text: applyTextEdits(script, found.edits),
    kept: found.manualSteps.flatMap((step) =>
      step.kind === "guarded-run-kept" ? [step.location] : [],
    ),
  };
};

const RUN = "npx openapi-typescript a.yaml -it";

describe("a test that keeps an old name keeps the runs of its body", () => {
  it.each([
    ["grep on the name", `grep -q openapi-typescript package.json && ${RUN}\n`],
    ["a function called with the bare name", `has openapi-typescript || ${RUN}\n`],
    ["a kept path", `[ -x /opt/bin/openapi-typescript ] || ${RUN}\n`],
    ["an if condition", `if grep -q openapi-typescript deps.txt; then ${RUN}; fi\n`],
    ["a while condition", `while ! grep -q openapi-typescript log; do ${RUN}; done\n`],
    ["an until condition", `until has openapi-typescript; do npm i -g openapi-typescript; done\n`],
  ])("%s", (_, script) => {
    const { text, kept } = migrated(script);

    expect(text).toBe(script);
    expect(kept).toEqual(["gen.sh"]);
  });

  it("keeps every run and install of the body, each with its step", () => {
    const script = `has openapi-typescript || npm i -g openapi-typescript\n${RUN}\n`;

    const { text, kept } = migrated(script);

    expect(text).toBe(script);
    expect(kept).toHaveLength(2);
  });
});

/** `"${args[@]}"`: words the tool cannot see, so a run before them keeps its name. */
const OPEN_ARGS = ['"$', '{args[@]}"'].join("");
const BIN = '"$tool_dir/node_modules/.bin/openapi-typescript"';

describe("a run whose name is kept keeps the file tests of its body", () => {
  it("the clawdi shape: the file test keeps its name with the kept run", () => {
    const script =
      `if [[ ! -x ${BIN} ]]; then\n  npm ci --prefix "$tool_dir"\nfi\n` + `${BIN} ${OPEN_ARGS}\n`;

    const { text, kept } = migrated(script);

    expect(text).toBe(script);
    expect(kept).toEqual(["gen.sh"]);
  });

  it("a file test in another body than the kept run is renamed", () => {
    const script = `check() { [ -x ${BIN} ]; }\n${BIN} ${OPEN_ARGS}\n`;

    const { text, kept } = migrated(script);

    expect(text).toContain('[ -x "$tool_dir/node_modules/.bin/openapi-typesafe" ]');
    expect(kept).toEqual([]);
  });
});

describe("what is no test that keeps an old name", () => {
  it("a run in another body than the test is renamed", () => {
    const script = `check() { grep -q openapi-typescript deps.txt && exit 0; }\ngen() { ${RUN}; }\n`;

    const { text, kept } = migrated(script);

    expect(text).toContain("gen() { npx openapi-typesafe a.yaml --immutable; }");
    expect(kept).toEqual([]);
  });

  it.each([
    ["printed text", `echo openapi-typescript && ${RUN}\n`],
    ["a renamed lookup", `command -v openapi-typescript || ${RUN}\n`],
    ["a renamed file test", `[ -x node_modules/.bin/openapi-typescript ] || ${RUN}\n`],
    ["a name after the last list", `${RUN} || grep -q openapi-typescript log\n`],
  ])("%s keeps no run", (_, script) => {
    const { text, kept } = migrated(script);

    expect(text).toContain("npx openapi-typesafe a.yaml --immutable");
    expect(kept).toEqual([]);
  });
});
