import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * The cases of review round 3 of ADR-048 step 2 (cases30 to cases32), checked in bash 5. Text
 * after a syntax error gets the policy's decision that the same line would get if bash ran it,
 * as a step; the words in the text of an expansion that fills a script get a step.
 */

const RENAMED = ["command-renamed", "flag-renamed"];
const STEP = ["old-name-in-command"];
const FILLED_BY_HEREDOC = 'eval "$(cat <<EOF\nnpx openapi-typescript a.yaml -it\nEOF\n)"\n';

/** The kinds of the changes and then of the steps of a shell script. */
function kindsOf(text: string): string[] {
  const found = scriptFindings(text, () => "gen.sh");
  return [...found.changes.map(({ kind }) => kind), ...found.manualSteps.map(({ kind }) => kind)];
}

describe("scriptFindings on a here-document that a shell runs", () => {
  it.for([
    // In single quotes a double quote is a character of the name: npx gets no bin name.
    [`sh <<EOF\npnpm exec '$(echo b)/openapi-typescript"$V"' a.yaml -it\nEOF\n`, []],
    [`sh <<EOF\nnpx 'openapi-typescript"$V"' a.yaml -it\nEOF\n`, []],
    ["sh <<EOF\nnpx '$(echo node_modules)/.bin/openapi-typescript' a.yaml -it\nEOF\n", RENAMED],
    ['sh <<EOF\nnpx "openapi-typescript$V" a.yaml -it\nEOF\n', STEP],
  ] as const)("decides %j as bash runs it", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });
});

describe("scriptFindings on the text of an expansion that fills a script", () => {
  it.for([
    ['eval "$(cat <<EOF\nnpx openapi-typescript a.yaml -it\nEOF\n)"\n', STEP],
    ["sh -c \"$(cat <<'EOF'\nnpx openapi-typescript a.yaml -it\nEOF\n)\"\n", STEP],
    [`eval "$(cat <<'EOF'\nnpx 'openapi-typescript\${V}' a.yaml -it\nEOF\n)"\n`, []],
    // A substitution that the shell outside runs is decided there, once.
    ['sh -c "x $(npx openapi-typescript a.yaml -it)"\n', RENAMED],
    ['eval "$(echo npx openapi-typescript a.yaml -it)"\n', STEP],
    ['eval "$(cat <<EOF\necho done\nEOF\n)"\n', []],
    [`npx openapi-typescript a.yaml -it\n${FILLED_BY_HEREDOC}`, [...RENAMED, ...STEP]],
  ] as const)("decides %j", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });

  it("names the word in the here-document", () => {
    const text = 'eval "$(cat <<EOF\nnpx openapi-typescript a.yaml -it\nEOF\n)"\n';

    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "22", word: "openapi-typescript" },
    ]);
  });
});

describe("scriptFindings on text after a syntax error", () => {
  it.for([
    ['echo )\necho "see https://openapi-ts.dev/openapi-typescript/x"\n', []],
    ["echo )\nexport X=/opt/openapi-typescript-helpers/bin\n", []],
    ["echo )\nnpx @hey-api/openapi-ts a.yaml\n", []],
    ["echo )\n# npx openapi-typescript a.yaml\n", []],
    // What echo prints is no command place (round 21).
    ['echo )\necho "use openapi-typescript here"\n', []],
    ["echo )\nnpx openapi-typescript a.yaml -it\n", STEP],
    ["echo )\nbuiltin eval npx 'openapi-typescript$((1+2))' a.yaml -it\n", STEP],
    ['echo )\ncat <<EOF | sh\nnpx "openapi-typescript"\\$(V)"" a.yaml -it\nEOF\n', STEP],
    ["echo )\nif true; then\n  npx openapi-typescript a.yaml -it\nfi\n", STEP],
    // A here-document that cat prints is data, as it is in the line bash runs.
    ["echo )\ncat <<EOF\nnpx openapi-typescript a.yaml -it\nEOF\n", []],
    // Each word in its role, also in a line that does not parse alone: an argument `….cmd` is
    // a file name, a program `….cmd` the bin.
    ["echo )\necho openapi-typescript.cmd\n", []],
    ["echo openapi-typescript.cmd )\n", []],
    ["echo )\nopenapi-typescript.cmd a.yaml -it\n", STEP],
    ["openapi-typescript.cmd a.yaml -it )\n", STEP],
  ] as const)("decides %j as bash would run the line", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });
});
