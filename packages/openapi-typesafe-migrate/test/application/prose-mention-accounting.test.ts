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
