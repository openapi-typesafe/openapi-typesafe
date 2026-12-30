import { describe, expect, it } from "vitest";
import { type ContinuedShell, LINE_CONTINUATIONS } from "../../src/domain/prose-words.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The class guard of round 28: a name at the end of a line that goes on at the next one is a
 * command in every kind of file, whatever its continuation mark. Each row of the table has a
 * file of its kind here, so a new row without a test fails the check of the kinds below.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;

/** A file of each kind of the table, which continues the generator's command after the name. */
const FILES: Readonly<Record<ContinuedShell, string>> = {
  // A .sh file is parsed and renamed; a file that holds shell text the tool does not parse is
  // read by the accounting (round 27, the nix regression).
  shell: "flake.nix",
  // Scripts of Windows are read as scripts, so their marks are tested in templates.
  cmd: "gen.cmd.tmpl",
  powershell: "gen.ps1.tmpl",
};

describe("migrateProject and line continuations", () => {
  it("LINE_CONTINUATIONS has a file of each kind in this test", () => {
    expect(Object.keys(LINE_CONTINUATIONS).sort()).toEqual(Object.keys(FILES).sort());
  });

  // Each variant alone: the bare name has nothing but the mark to make it a command, so it is
  // the row that fails without the table; the runner variant guards the other reading.
  const variants = [
    ["bare", ""],
    ["runner", "npx --no-install "],
  ] as const;
  const rows = (Object.entries(LINE_CONTINUATIONS) as [ContinuedShell, string][]).flatMap(
    ([kind, mark]) => variants.map(([variant, prefix]) => [kind, variant, mark, prefix] as const),
  );

  it.each(rows)(
    "migrateProject gives a step at a name the %s mark continues, %s",
    async (kind, _variant, mark, prefix) => {
      const path = FILES[kind];
      const text = `${prefix}openapi-typescript ${mark}\n  a.yaml -o x.ts\n`;

      const result = await migratedMakefile({ "package.json": MANIFEST, [path]: text }, {});

      const lines = result.allSteps.map((step) => ("location" in step ? step.location : ""));
      expect(lines).toContain(`${path}:1`);
    },
  );

  it.each(["^", "`"])(
    "migrateProject reads a sentence with %s inside a word as prose",
    async (mark) => {
      const text = `The types come from openapi-typescript and x${mark}y.\n`;

      const result = await migratedMakefile({ "package.json": MANIFEST, "NOTES.txt": text }, {});

      expect(result.allSteps).toEqual([]);
    },
  );
});
