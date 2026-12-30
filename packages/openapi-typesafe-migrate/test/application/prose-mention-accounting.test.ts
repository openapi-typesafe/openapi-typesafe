import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The prose forms of the old name that the real corpus showed as false steps (ADR-048, "Fail
 * closed", accounting, 2026-12-26): a code span of the name and a version, a docstring or a
 * PowerShell block comment, and a Nix attribute that defines a package of the name. Each case
 * is a small fixture of one form; each beside it keeps the step of a form that may run.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const LEFT = "old-name-left";
/** The opening of a Nix interpolation, written apart so it is no template placeholder. */
const INTERPOLATION = ["$", "{"].join("");

/** The places of the old-name-left steps of a project of one more file. */
async function leftSteps(path: string, text: string): Promise<(string | undefined)[]> {
  const result = await migratedMakefile({ "package.json": MANIFEST, [path]: text }, {});
  return result.allSteps
    .filter(({ kind }) => kind === LEFT)
    .map((step) => ("location" in step ? step.location : undefined));
}

describe("migrateProject and prose forms of the old name", () => {
  it.each([
    ["a code span of the name and a version", "docs/a.md", "| `openapi-typescript 7.13.0` |\n"],
    ["a code span of the pinned package", "docs/a.md", "Uses `openapi-typescript@7`.\n"],
    [
      "a module docstring",
      "tools/gen.py",
      '"""Runs ``openapi-typescript`` over\nthe schema.\n"""\nimport os\n',
    ],
    [
      "a function docstring",
      "tools/gen.py",
      'def gen():\n    """\n    Calls openapi-typescript a.yaml -o b.ts.\n    """\n    return 1\n',
    ],
    [
      "a PowerShell block comment",
      "tools/gen.ps1",
      "<#\n.SYNOPSIS\n  npx openapi-typescript a.yaml -o b.ts\n#>\nWrite-Host ok\n",
    ],
    [
      "a Nix attribute that defines the package",
      "nix/overlay.nix",
      "final: prev: {\n  openapi-typescript = final.callPackage ./packages/openapi-typescript { };\n}\n",
    ],
  ])("migrateProject gives %s no step", async (_, path, text) => {
    expect(await leftSteps(path, text)).toEqual([]);
  });

  it.each([
    ["a code span of a command", "docs/a.md", "Run `npx openapi-typescript a.yaml`.\n", 1],
    [
      "a triple-quoted string a call takes",
      "tools/gen.py",
      'import subprocess\nsubprocess.run(\n    """npx openapi-typescript a.yaml -o b.ts""",\n)\n',
      3,
    ],
    [
      "a Nix attribute whose value runs the name",
      "nix/overlay.nix",
      `{\n  openapi-typescript = "${INTERPOLATION}pkgs.nodejs}/bin/npx openapi-typescript a.yaml";\n}\n`,
      2,
    ],
  ])("migrateProject keeps the step of %s", async (_, path, text, line) => {
    expect(await leftSteps(path, text)).toEqual([`${path}:${line}`]);
  });
});

/**
 * The class guard of the prose rule (round 27): plain words after the name make a sentence only
 * where nothing else on the line says it runs. A path into `node_modules` or `bin` and a line
 * continuation each make it a command, whatever plain words follow.
 */
const COMMAND_FORMS: readonly (readonly [string, string, string])[] = [
  ["a continued run by path", "flake.nix", "node ./node_modules/.bin/openapi-typescript \\"],
  ["a bin path and a bare word", "flake.nix", "node_modules/.bin/openapi-typescript schema"],
  ["a project bin path", "flake.nix", "./bin/openapi-typescript schema"],
  ["a package file run by node", "flake.nix", "node node_modules/openapi-typescript/x.js schema"],
  ["a Windows bin path", "gen.bat.tmpl", "node_modules\\.bin\\openapi-typescript schema"],
  ["a continued bare name", "flake.nix", "openapi-typescript \\"],
];

describe("migrateProject and the command forms of the prose rule", () => {
  it.each(COMMAND_FORMS)("migrateProject gives %s a step", async (_, path, line) => {
    expect(await leftSteps(path, `x\n${line}\n`)).toEqual([`${path}:2`]);
  });

  it.each([
    [
      "a name after a batch condition",
      "gen.bat",
      "if exist a.yaml openapi-typescript a.yaml -o x.ts",
    ],
    ["a name after cmd /c", "gen.bat.tmpl", "cmd /c openapi-typescript a.yaml -o x.ts"],
    ["a name after time", "gen.py", "os.system('time openapi-typescript a.yaml -o x.ts')"],
    [
      "a name after a computed program",
      "gen.ps1.tmpl",
      "& $npm.Source openapi-typescript $url -o $out",
    ],
    [
      "a name with an option first",
      "gen.bat.tmpl",
      "call x openapi-typescript --output=x.ts a.yaml",
    ],
  ])("migrateProject gives %s in the middle of a line a step", async (_, path, line) => {
    expect(await leftSteps(path, `x\n${line}\n`)).toEqual([`${path}:2`]);
  });

  it.each([
    ["a version number", "  ✨ openapi-typescript 7.10.1 -o"],
    ["an expansion in a message", '  print(f"[gen] openapi-typescript exited with code {x.code}")'],
    [
      "an expansion with no option",
      `  console.error(\`[gen] openapi-typescript exited with ${INTERPOLATION}code}\`);`,
    ],
    ["a path in a sentence", "  Keep in sync with openapi-typescript in Web/package.json; ok"],
    ["a file name in a sentence", '  d = "what openapi-typescript makes from openapi.json"'],
    ["a comment mark", '  "content": "by openapi-typescript.\\n * Do not change"'],
    ["a regular expression", "  /openapi-typescript@\\d+\\.\\d+ /,"],
  ])("migrateProject reads %s in the middle of a line as prose", async (_, line) => {
    expect(await leftSteps("tools/gen.py", `x\n${line}\n`)).toEqual([]);
  });

  it("migrateProject keeps a sentence after the name as prose", async () => {
    expect(await leftSteps("notes.nix", "# x\n  openapi-typescript is used by the app\n")).toEqual(
      [],
    );
  });
});
