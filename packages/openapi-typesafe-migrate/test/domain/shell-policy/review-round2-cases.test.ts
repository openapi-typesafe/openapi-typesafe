import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * The cases of review round 2 of ADR-048 step 2 (cases21 and cases22), checked in bash 5: a
 * command that bash runs is renamed, or gets a step where the tool cannot name it; text that
 * bash does not run gets a step where it names the old package, and is never silent.
 */

const RENAMED = ["command-renamed", "flag-renamed"];
const STEP = ["old-name-in-command"];

/** The kinds of the changes and then of the steps of a shell script. */
function kindsOf(text: string): string[] {
  const found = scriptFindings(text, () => "gen.sh");
  return [...found.changes.map(({ kind }) => kind), ...found.manualSteps.map(({ kind }) => kind)];
}

describe("scriptFindings on text that bash does not run", () => {
  it.for([
    'npx "openapi-typescript a.yaml -it\n',
    "npx 'openapi-typescript a.yaml -it\n",
    "echo )\nnpx openapi-typescript a.yaml -it\n",
    'echo )\nnpx "openapi-typescript" a.yaml -it\n',
    'echo )\nnpx "openapi-typescript a.yaml -it"\n',
    'echo )\nnpx "openapi-typescript a.yaml -it\n',
    "echo )\nnpx 'openapi-typescript a.yaml -it\n",
    "echo )\nnpx $'openapi-typescript a.yaml -it\n",
    'echo $(\nnpx "openapi-typescript a.yaml -it\n',
  ])("gives a step to %j", (text) => {
    expect(kindsOf(text)).toEqual(STEP);
  });

  // Unread words get the policy's decision in their role (review round 3): npx reads
  // `openapi-typescript/x` as a repository, not the package, so a line bash runs gets nothing,
  // and so does the same line after a syntax error.
  it("decides a word after a syntax error as it decides the line bash runs", () => {
    expect(kindsOf("echo )\nnpx openapi-typescript/x a.yaml -it\n")).toEqual([]);
    expect(kindsOf("npx openapi-typescript/x a.yaml -it\n")).toEqual([]);
  });
});

describe("scriptFindings on the text that eval parses again", () => {
  it.for([
    [`eval eval "\\"npx 'openapi-typescript\\\${V}' a.yaml -it\\""\n`, STEP],
    ['eval eval "\\"npx openapi-typescript a.yaml -it\\""\n', RENAMED],
    ['eval eval "npx openapi-typescript a.yaml -it"\n', RENAMED],
    [`eval eval "\\"npx 'openapi-typescript\\$(true)' a.yaml -it\\""\n`, STEP],
    [`eval eval "'npx openapi-typescript a.yaml -it'"\n`, RENAMED],
    [`eval "eval \\"npx 'openapi-typescript\\\${V}' a.yaml -it\\""\n`, STEP],
    [`eval "eval 'npx \\"openapi-typescript\\\${V}\\" a.yaml -it'"\n`, STEP],
    ['eval eval eval "\\"npx openapi-typescript a.yaml -it\\""\n', RENAMED],
    // The single quotes keep `${V}` literal: npx gets `openapi-typescript${V}`, no generator.
    [`sh -c "eval \\"npx 'openapi-typescript\\\\\\\${V}' a.yaml -it\\""\n`, []],
    [`sh -c 'eval "npx '"'"'openapi-typescript\${V}'"'"' a.yaml -it"'\n`, STEP],
    [`bash -c 'sh -c "npx '\\''openapi-typescript\${V}'\\'' a.yaml -it"'\n`, STEP],
    ["eval npx openapi-typescript a.yaml -it\n", RENAMED],
    ['eval "npx" "openapi-typescript a.yaml -it"\n', RENAMED],
    [`eval npx "'openapi-typescript'" a.yaml -it\n`, RENAMED],
    [`eval npx "openapi-typescript\\\${V}" a.yaml -it\n`, STEP],
    ["eval 'npx openapi-typescript' a.yaml -it\n", RENAMED],
    // eval joins the words with a space: npx gets `openapi- typescript`, no generator.
    [`eval "npx 'openapi-" "typescript' a.yaml -it"\n`, []],
    ['eval "npx openapi-""typescript a.yaml -it"\n', STEP],
    // bash runs a program named by the whole line: a step, as the tool cannot tell.
    ['eval \\"npx openapi-typescript a.yaml -it\\"\n', STEP],
    ['command eval "\\"npx openapi-typescript a.yaml -it\\""\n', STEP],
    ['builtin eval "npx openapi-typescript a.yaml -it"\n', RENAMED],
    ["builtin eval npx 'openapi-typescript' a.yaml -it\n", RENAMED],
    // `--` ends the options of eval: bash does not join it into the script.
    ["eval -- npx 'openapi-typescript' a.yaml -it\n", RENAMED],
    [`x='"npx openapi-typescript a.yaml -it"'; eval eval "$x"\n`, STEP],
    [`sh -c 'eval "$0"' 'npx openapi-typescript a.yaml -it'\n`, RENAMED],
  ] as const)("decides %j as bash runs it", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });

  it("renames eval's words where they are written, joined or not", () => {
    const text = "eval npx 'openapi-typescript' a.yaml -it\n";

    expect(scriptFindings(text, String).edits).toEqual([
      { start: 10, end: 28, text: "openapi-typesafe" },
      { start: 37, end: 40, text: "--immutable" },
    ]);
  });
});
