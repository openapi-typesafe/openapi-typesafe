import { describe, expect, it } from "vitest";
import { migratedProjectFiles } from "../support/program-oracle.js";

/**
 * A file that starts the generator itself and also calls a script with an old flag: the edits of
 * its own commands (started-commands.ts) and the call graph read the same file.
 */

const OWN = "npx openapi-typescript b.yaml -it";
const OWN_AFTER = "npx openapi-typesafe b.yaml --immutable";
const CALL = "npm run gen -- -it";
const MANIFEST = JSON.stringify({
  scripts: { gen: "openapi-typescript a.yaml" },
  devDependencies: { "openapi-typescript": "^7" },
});
const ROOT = JSON.stringify({ workspaces: ["web"] });
const JAVASCRIPT = 'import { execSync } from "node:child_process";\n';
const PYTHON = "import subprocess\n";
/** The line of each file below that calls the script. */
const CALL_LINE = 3;

/** The lists of Python that hold a command. */
const listed = (command: string): string =>
  `[${command
    .split(" ")
    .map((word) => `"${word}"`)
    .join(", ")}]`;

/** Each file with its own command and the call, in the folder of the script. */
const inJavaScript = (own: string, options: string): string =>
  `${JAVASCRIPT}execSync("${own}"${options});\nexecSync("${CALL}"${options});\n`;
const inPython = (own: string, options: string): string =>
  `${PYTHON}subprocess.run(${listed(own)}${options})\nsubprocess.run(${listed(CALL)}${options})\n`;
const inToml = (own: string): string => `[tasks.gen]\nrun = """\n${own} && ${CALL}"""\n`;

type SourceOf = (own: string, options: string) => string;
const CASES: readonly (readonly [string, SourceOf, string])[] = [
  ["run.mjs", inJavaScript, ', { cwd: "web" }'],
  ["run.py", inPython, ', cwd="web"'],
];
const KEEPING: readonly (readonly [string, SourceOf])[] = [
  ["run.mjs", inJavaScript],
  ["run.py", inPython],
  ["mise.toml", inToml],
];
/** The files whose calls are found line by line: the script is renamed, and the call has a step. */
const LINE_READ: readonly (readonly [string, SourceOf])[] = [
  ["run.ps1", (own) => `# x\n${own}\n${CALL}\n`],
  ["run.bat", (own) => `@echo off\r\n${own}\r\ncall ${CALL}\r\n`],
  ["flake.nix", (own) => `{ buildPhase = ''\n  ${own}\n  ${CALL}\n''; }\n`],
];

/** The steps for a script that keeps its name because of a call: one at each of the two. */
const keptBy = (manifest: string, location: string) => [
  {
    path: manifest,
    step: expect.objectContaining({ kind: "caller-arguments", location, flags: ["-it"] }),
  },
  {
    path: manifest,
    step: expect.objectContaining({ kind: "old-name-in-command", location: "scripts.gen" }),
  },
];

describe("migrateProject and a file that starts the generator and calls a script", () => {
  it.each(KEEPING)("renames the own command of %s and keeps the script", async (path, sourceOf) => {
    const project = { "package.json": MANIFEST, [path]: sourceOf(OWN, "") };

    const { textOf, steps } = await migratedProjectFiles(project);

    expect(textOf(path)).toBe(sourceOf(OWN_AFTER, ""));
    expect(textOf("package.json")).toContain('"gen":"openapi-typescript a.yaml"');
    expect(steps).toEqual(keptBy("package.json", `${path}:${CALL_LINE}`));
  });

  it.each(CASES)("reads the folder that %s starts both in", async (path, sourceOf, options) => {
    const project = {
      "package.json": ROOT,
      "web/package.json": MANIFEST,
      [path]: sourceOf(OWN, options),
    };

    const { textOf, steps } = await migratedProjectFiles(project);

    expect(textOf(path)).toBe(sourceOf(OWN_AFTER, options));
    expect(textOf("web/package.json")).toContain('"gen":"openapi-typescript a.yaml"');
    expect(steps).toEqual(keptBy("web/package.json", `${path}:${CALL_LINE}`));
  });

  it.each(LINE_READ)("gives the call in %s one step", async (path, sourceOf) => {
    const project = { "package.json": MANIFEST, [path]: sourceOf(OWN, "") };

    const { textOf, steps } = await migratedProjectFiles(project);

    expect(textOf(path)).toBe(sourceOf(OWN_AFTER, ""));
    expect(steps).toEqual([
      {
        path: "package.json",
        step: expect.objectContaining({
          kind: "caller-arguments",
          location: `${path}:${CALL_LINE}`,
        }),
      },
    ]);
  });
});
