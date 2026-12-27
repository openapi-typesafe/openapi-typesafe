import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { mayNameGenerator } from "../../src/domain/package-names.js";
import { bash5For } from "../support/bash-oracle.js";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * A command file is read only when it may name the generator (config-steps.ts `whenNamed`). A
 * JSON or YAML escape can write the name (`openapi-\u0074ypescript`), so the gate lets a file in
 * that holds one half of the name and an escape.
 */

/** `${A}`, built so no template string looks like it was meant. */
const BRACED_A = ["$", "{A}"].join("");

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const resultOf = (path: string, text: string) =>
  fileResult({ files: { "package.json": MANIFEST, [path]: text }, unlisted: {} }, path);

describe("mayNameGenerator", () => {
  it.each([
    ["the name as written", "npx openapi-typescript", true],
    ["an escape in the second half", "npx openapi-\\u0074ypescript", true],
    ["an escape in the first half", "npx \\x6fpenapi-typescript", true],
    ["an escape for the hyphen", "npx openapi\\x2dtypescript", true],
    ["half of the name and no escape", "npx openapi-generator typescript", false],
    ["an escape and no half of the name", "echo a\\tb", false],
    ["half of the name before a hole", "npx openapi-{{ v }}", true],
    ["a hole and no half of the name", "npx {{ tool }}", false],
    ["half of the name before a variable", "npx openapi-$KIND", true],
    ["half of the name after a variable", `npx ${BRACED_A}typescript`, true],
    ["half of the name split by quotes", "npx 'openapi-'typescript", true],
    ["a quote inside the other half", 'npx open"api-typescript"', true],
    ["half of the name and a variable far from it", `npx openapi-${"x".repeat(40)}$V`, true],
    ["a variable on the far side of the half", "npx $V/openapi-generator", true],
    // Each completer alone lets the file in.
    ["only a backquote", "# escape=`\nRUN npx openapi-`\ntypescript", true],
    ["only a double quote", 'npx "openapi-"typescript', true],
    ["only a brace", "npx openapi-{{ v }}", true],
    ["only a backslash", "npx openapi-\\\ntypescript", true],
    ["closes but no opener", "npx openapi-) } x", false],
    ["half of the name and a completer far away", `A=openapi-\n${"#".repeat(4000)}\n$B`, true],
  ])("mayNameGenerator reads %s", (_, text, isPossible) => {
    expect(mayNameGenerator(text)).toBe(isPossible);
  });
});

// Round 9 of step 3: a name that the shell completes was silent everywhere, as the gate let no
// such file in; the gate now does, and a program that may be completed to the name gets a step.
describe("migrateProject and a name that the shell completes", () => {
  it.each([
    ["gen.sh", "KIND=typescript\nnpx openapi-$KIND a.yaml\n", "openapi-$KIND"],
    ["gen.sh", `A=openapi-\nnpx ${BRACED_A}typescript a.yaml\n`, `${BRACED_A}typescript`],
    ["gen.sh", "npx 'openapi-'typescript a.yaml\n", "'openapi-'typescript"],
    ["gen.sh", "npx $'openapi-\\x74ypescript' a.yaml\n", "$'openapi-\\x74ypescript'"],
    // Bash cuts the text of `$'…'` at a NUL, so it runs the generator.
    ["gen.sh", "npx $'openapi-typescript\\x00junk' a.yaml\n", "$'openapi-typescript\\x00junk'"],
    ["gen.sh", "npx $'openapi-typescript\\0' a.yaml\n", "$'openapi-typescript\\0'"],
    [
      ".gitlab-ci.yml",
      "j:\n  variables: {KIND: typescript}\n  script:\n    - npx openapi-$KIND a.yaml\n",
      "openapi-$KIND",
    ],
    ["ci.yml", "note: \"npx 'openapi-'typescript a.yaml\"\n", "'openapi-'typescript"],
  ])("migrateProject gives %s a step for %j", async (path, text, word) => {
    const result = await resultOf(path, text);

    expect(result.words).toEqual([word]);
  });
});

describe("migrateProject and a name written with escapes", () => {
  it("migrateProject reads a Dockerfile name that a backquote escape joins", async () => {
    const text = "# escape=`\nFROM node\nRUN npx openapi-`\ntypescript a.yaml\n";

    const result = await resultOf("Dockerfile", text);

    expect(result.words).toEqual(["openapi-`\ntypescript"]);
  });

  it("migrateProject reports a Dockerfile exec form with a JSON escape in the name", async () => {
    const text = 'FROM node\nRUN ["npx", "openapi-\\u0074ypescript", "a.yaml"]\n';

    const result = await resultOf("Dockerfile", text);

    expect(result.words).toEqual(["openapi-\\u0074ypescript"]);
  });

  it("migrateProject reads a workflow command with a YAML escape in the name", async () => {
    const text = 'jobs:\n  a:\n    steps:\n      - run: "npx openapi-\\x74ypescript a.yaml"\n';

    const result = await resultOf(".github/workflows/gen.yml", text);

    expect(result.words).toEqual(["openapi-\\x74ypescript"]);
  });
});

// Round 9 review of step 3: a program word that only expansions make (`"$A$B"`) held no half of
// the name, so it was silent where the script sets each expansion to one plain value.
/** What bash 5 makes of the program word of the last line of a script. */
function bashProgramWord(bash: string, script: string): string {
  const lines = script.trimEnd().split("\n");
  const word = (lines.at(-1) ?? "").split(" ")[1] ?? "";
  const shown = [...lines.slice(0, -1), `printf %s ${word}`].join("\n");
  return spawnSync(bash, ["-c", shown], { encoding: "utf8" }).stdout;
}

describe("migrateProject and a program word that known values compose", () => {
  const BRACED_B = ["$", "{B}"].join("");
  it.for([
    [`A=openapi-\nB=typescript\nnpx "$A$B" a.yaml\n`, '"$A$B"', ""],
    [
      `A=openapi-\nB=typescript\nnpx "${BRACED_A}${BRACED_B}" a.yaml\n`,
      `"${BRACED_A}${BRACED_B}"`,
      "",
    ],
    [`A='openapi-'\nnpx "$A"typescript@7 a.yaml\n`, '"$A"typescript@7', ""],
    // B has no value in the file, so it may be any text, `typescript` too.
    [`A=openapi-\nnpx "$A$B" a.yaml\n`, '"$A$B"', "B=typescript\n"],
  ] as const)(
    "migrateProject gives %j a step, and bash runs the generator",
    async ([text, word, setting], context) => {
      const bash = bash5For(context);

      const result = await resultOf("gen.sh", text);

      expect(result.words).toEqual([word]);
      expect(bashProgramWord(bash, `${setting}${text}`)).toMatch(/^openapi-typescript/);
    },
  );

  it.for([`A=openapi-\nB=fetch\nnpx "$A$B" a.yaml\n`, `A=foo-\nB=typescript\nnpx "$A$B" a.yaml\n`])(
    "migrateProject keeps %j quiet: its values spell another name",
    async (text) => {
      const result = await resultOf("gen.sh", text);

      expect(result.words).toEqual([]);
    },
  );

  it("migrateProject gives a step where one of two values may spell the name", async () => {
    const result = await resultOf("gen.sh", `A=foo-\nA=openapi-\nnpx "$A"typescript a\n`);

    expect(result.words).toEqual(['"$A"typescript']);
  });
});

// Round 9 review of step 3: what `printf` or `echo -e` writes with escapes was unread, so a name
// that only the escapes spell (`openapi-\x74ypescript`) was silent where a shell runs the text.
/** What bash 5 writes for the writer before `| sh` on the first line of a script. */
const writtenByBash = (bash: string, script: string): string =>
  spawnSync(bash, ["-c", (script.split("\n")[0] ?? "").replace(/ \| sh$/, "")], {
    encoding: "utf8",
  }).stdout;

describe("migrateProject and a name that printf or echo -e escapes write", () => {
  it.for([
    "printf 'npx openapi-\\x74ypescript a\\n' | sh\n",
    "printf 'npx openapi-\\164ypescript a\\n' | sh\n",
    "printf '%b\\n' 'npx openapi-\\x74ypescript a' | sh\n",
    "echo -e 'npx openapi-\\x74ypescript a' | sh\n",
    "echo -e 'npx openapi-\\0164ypescript a\\c' | sh\n",
    "echo -e 'npx openapi-\\u0074ypescript a' | sh\n",
  ])("migrateProject gives %j a step, as bash writes the name", async (text, context) => {
    const bash = bash5For(context);

    const result = await resultOf("gen.sh", text);

    expect(result.words).toHaveLength(1);
    expect(writtenByBash(bash, text)).toContain("npx openapi-typescript a");
  });

  it.for([
    "echo -e 'x\\cnpx openapi-\\x74ypescript a' | sh\n",
    "echo -e 'npx openapi-typescrip\\qt a' | sh\n",
    "echo 'npx openapi-\\x74ypescript a' | sh\n",
    "printf 'npx openapi-\\0164ypescript a\\n' | sh\n",
  ])("migrateProject keeps %j quiet, as bash writes no such name", async (text, context) => {
    const bash = bash5For(context);

    const result = await resultOf("gen.sh", text);

    expect(result.words).toEqual([]);
    expect(writtenByBash(bash, text)).not.toContain("openapi-typescript");
  });

  it("migrateProject reads printf -v with an escape as the value it sets", async () => {
    const result = await resultOf("gen.sh", "printf -v G 'openapi-\\x74ypescript'\nnpx \"$G\" a\n");

    expect(result.words).toEqual(["'openapi-\\x74ypescript'"]);
  });

  it("migrateProject gives a step where a first-shell expansion sits among escapes", async () => {
    const result = await resultOf("gen.sh", 'echo -e "npx openapi-$X\\x74 a" | sh\n');

    expect(result.words).toHaveLength(1);
  });
});
