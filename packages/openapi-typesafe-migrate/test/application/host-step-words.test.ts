import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { KEPT_BATCH, RENAMED_BATCH } from "../support/batch-command-cases.js";
import { KEPT_JAVASCRIPT, RENAMED_JAVASCRIPT } from "../support/javascript-command-cases.js";
import { KEPT_NIX, RENAMED_NIX } from "../support/nix-command-cases.js";
import { KEPT_POWERSHELL, RENAMED_POWERSHELL } from "../support/powershell-command-cases.js";
import { migratedProgram } from "../support/program-oracle.js";
import { KEPT_PYTHON, RENAMED_PYTHON } from "../support/python-command-cases.js";

/**
 * A reader of another language puts a stand-in where the language fills a word (host-words.ts). A
 * step must name such a word as the file writes it: the user has never seen the stand-in.
 */

const DOLLAR = "$";
const STAND_IN = "__host_";
const PYTHON = "import subprocess\n";
const NODE = 'import { execSync, spawnSync } from "node:child_process";\n';
const NAME = "openapi-typescript";

const line = (command: string, start: string, end: string): string => `${start}${command}${end}\n`;
/** A command line that a shell of the language reads, by the file it stands in. */
const LINES: readonly (readonly [string, string, (command: string) => string])[] = [
  ["gen.mjs", `${DOLLAR}{cfg}`, (command) => line(command, `${NODE}execSync(\``, "`);")],
  ["gen.ts", `${DOLLAR}{cfg}`, (command) => line(command, `${NODE}execSync(\``, "`);")],
  ["gen.py", "{cfg}", (command) => line(command, `${PYTHON}subprocess.run(f"`, '", shell=True)')],
  ["gen.ps1", `${DOLLAR}cfg`, (command) => line(command, "", "")],
  ["gen.ps1", `"${DOLLAR}PSScriptRoot/x"`, (command) => line(command, "", "")],
  ["gen.cmd", "%CFG%", (command) => line(command, "", "")],
  [
    "flake.nix",
    `${DOLLAR}{cfg}`,
    (command) => line(command, "{\n  buildPhase = ''\n    ", "\n  '';\n}"),
  ],
];
/** Commands that get a step, with a word that the language fills at \`HOLE\`. */
const HOLE = "<hole>";
const COMMANDS: readonly string[] = [
  `npx ${NAME} a.yaml --prettier-config ${HOLE}`,
  `npx ${NAME} a.yaml --prettier-config ${HOLE}/x`,
  `npx ${NAME} a.yaml b.yaml ${HOLE}`,
  `npx ${NAME} a.yaml --auth ${HOLE} b.yaml`,
  `npx ${NAME} a.yaml --redoc=${HOLE}`,
  `npx ${NAME} a.yaml -it${HOLE}`,
  `npx ${NAME} ${HOLE}`,
  `npx ${NAME}@7 a.yaml -it --prettier-config ${HOLE}`,
  `npx ${NAME}@${HOLE} a.yaml -it`,
  `npx -p ${NAME}@7 ${NAME} a.yaml --prettier-config ${HOLE}`,
  `npx -p ${NAME}@7 ${HOLE}/${NAME} a.yaml -it`,
  `${HOLE}/bin/${NAME} a.yaml -it`,
  `node ${HOLE}/node_modules/${NAME}/bin/cli.js a.yaml -it`,
  `test -f ${HOLE}/${NAME} && npx ${NAME} a.yaml -it`,
  `PATH=${HOLE} ${NAME} a.yaml -it`,
  `GEN=${NAME} ${HOLE} a.yaml -it`,
  `ln -s ${HOLE}/${NAME} x`,
];
const HOST_FILES: readonly (readonly [string, string])[] = [
  ...[...RENAMED_JAVASCRIPT, ...KEPT_JAVASCRIPT].map(([, text]) => ["gen.mjs", text] as const),
  ...[...RENAMED_PYTHON, ...KEPT_PYTHON].map(([, text]) => ["gen.py", text] as const),
  ...[...RENAMED_POWERSHELL, ...KEPT_POWERSHELL].map(([, text]) => ["gen.ps1", text] as const),
  ...[...RENAMED_BATCH, ...KEPT_BATCH].map(([, text]) => ["gen.bat", text] as const),
  ...[...RENAMED_NIX, ...KEPT_NIX].map(([, text]) => ["flake.nix", text] as const),
];

/** The steps of a file, as the log keeps them and as the report prints them. */
async function shownSteps(path: string, text: string): Promise<string> {
  const { steps } = await migratedProgram(path, text);
  return steps.map((step) => `${JSON.stringify(step)}\n${manualStepMessage(step)}`).join("\n");
}

describe("the words of a step in a file of another language", () => {
  it.each(
    LINES.flatMap(([path, hole, inFile]) =>
      COMMANDS.map((command) => [path, command, inFile(command.replace(HOLE, hole))] as const),
    ),
  )("%s: %s names no stand-in", async (path, _, text) => {
    expect(await shownSteps(path, text)).not.toContain(STAND_IN);
  });

  it("no file of the command cases gives a step with a stand-in", async () => {
    const shown = await Promise.all(HOST_FILES.map(([path, text]) => shownSteps(path, text)));

    expect(shown.filter((one) => one.includes(STAND_IN))).toEqual([]);
  });

  it.each(LINES)(
    "%s: a step names the value %s as the file writes it",
    async (path, hole, inFile) => {
      const text = inFile(`npx ${NAME} a.yaml --prettier-config ${hole}`);

      const { steps } = await migratedProgram(path, text);

      expect(steps).toContainEqual(expect.objectContaining({ kind: "extra-schema", word: hole }));
    },
  );

  it("a step names an argument of a list as the program writes it", async () => {
    const list = `["${NAME}", "a.yaml", "--prettier-config", join(root, "x")]`;

    const { steps } = await migratedProgram("gen.mjs", `${NODE}spawnSync("npx", ${list});\n`);

    expect(steps).toContainEqual(
      expect.objectContaining({ kind: "extra-schema", word: 'join(root, "x")' }),
    );
  });
});
