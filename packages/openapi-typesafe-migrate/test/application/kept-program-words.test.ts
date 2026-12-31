import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { migratedProgram } from "../support/program-oracle.js";

/**
 * A command that the tool keeps for a reason of its own (a pinned version, a path of the old
 * package) is changed by hand, so its steps name every word that must change with it.
 */

const NAME = "openapi-typescript";
const FILE = "node_modules/openapi-typescript/bin/cli.js";
const OTHER_PATH = "/usr/local/bin/openapi-typescript";
const PATH = "gen.sh";

const stepsOf = async (command: string) => (await migratedProgram(PATH, `${command}\n`)).steps;

describe("the words after a program that the tool keeps", () => {
  it.each([
    ["a pinned version", `npx ${NAME}@7 a.yaml -it`, { kind: "versioned-command" }],
    ["a pinned version of a variable", `npx ${NAME}@$V a.yaml -it`, { kind: "versioned-command" }],
    ["a pinned launch", `npx -p ${NAME}@7 ${NAME} a.yaml -it`, { kind: "pinned-package" }],
    ["a file of the old package", `node ${FILE} a.yaml -it`, { kind: "old-package-file" }],
  ])("%s names the old flags after it", async (_, command, step) => {
    const steps = await stepsOf(command);

    expect(steps).toEqual([expect.objectContaining({ ...step, flags: ["-it"] })]);
    expect(steps.map(manualStepMessage).join()).toMatch(/, and rename -it to --immutable$/);
  });

  // pnpm takes the package before its subcommand: the words after the package are no schemas.
  it.each(["-s --package", "--package", "--silent --dir web --package"])(
    "pnpm %s <pinned> dlx gives the steps of pnpm dlx --package <pinned>",
    async (options) => {
      const before = await stepsOf(`pnpm ${options} ${NAME}@7 dlx ${NAME} a.yaml -it`);
      const after = await stepsOf(`pnpm dlx --package ${NAME}@7 ${NAME} a.yaml -it`);

      expect(before).toEqual(after);
      expect(before).toMatchObject([{ kind: "pinned-package", program: NAME, flags: ["-it"] }]);
    },
  );

  it("pnpm --package <package> dlx is renamed with its package and its flags", async () => {
    const { text, steps } = await migratedProgram(
      PATH,
      `pnpm --package=${NAME} dlx ${NAME} a.yaml -it\n`,
    );

    expect(text).toBe("pnpm --package=openapi-typesafe dlx openapi-typesafe a.yaml --immutable\n");
    expect(steps).toEqual([]);
  });

  it.each(["npx -p", "pnpm dlx --package", "pnpm --package"])(
    "%s of a variable with a pinned package keeps the program too",
    async (launcher) => {
      const [before, after] = launcher === "pnpm --package" ? [launcher, "dlx "] : [launcher, ""];
      const command = `P=${NAME}@7\n${before} $P ${after}${NAME} a.yaml -it\n`;

      const { text, steps } = await migratedProgram(PATH, command);

      expect(text).toBe(command);
      expect(steps).toMatchObject([
        { kind: "versioned-command", location: "gen.sh:1" },
        { kind: "pinned-package", location: "gen.sh:2", program: NAME, flags: ["-it"] },
      ]);
    },
  );

  it.each([
    ["flags the tool cannot see", `npx -p ${NAME} ${NAME} a.yaml $FLAGS`],
    ["a flag that quotes split", `npx -p ${NAME} ${NAME} a.yaml -"it"`],
    ["a command line in quotes", `pnpm --package=${NAME} -c dlx '${NAME} a.yaml -it | cat'`],
  ])(
    "a launch whose program is kept for %s keeps its package, with a step at each",
    async (_, command) => {
      const { text, steps } = await migratedProgram(PATH, `${command}\n`);

      expect(text).toBe(`${command}\n`);
      expect(steps.map(({ kind }) => kind)).toEqual(["old-name-in-command", "old-name-in-command"]);
    },
  );

  it("a launch of another program renames the package it installs", async () => {
    const { text, steps } = await migratedProgram(PATH, `npx -p ${NAME} ./other.sh $FLAGS\n`);

    expect(text).toBe("npx -p openapi-typesafe ./other.sh $FLAGS\n");
    expect(steps).toEqual([]);
  });

  it("a program at another path names the old flags after it", async () => {
    const steps = await stepsOf(`${OTHER_PATH} a.yaml -it --redoc r.yaml`);

    expect(steps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", keptFlags: ["-it", "--redoc"] }),
    ]);
  });

  it.each([`npx ${NAME}@7`, `npx -p ${NAME}@7 ${NAME}`, `node ${FILE}`, OTHER_PATH])(
    "%s has a step at a word that becomes a schema too many",
    async (program) => {
      const steps = await stepsOf(`${program} a.yaml --prettier-config .prettierrc`);

      expect(steps).toHaveLength(2);
      expect(steps).toContainEqual(
        expect.objectContaining({ kind: "extra-schema", word: ".prettierrc" }),
      );
    },
  );

  it.each([`npx ${NAME}@7`, `npx -p ${NAME}@7 ${NAME}`])(
    "%s has a step at a removed option and at an odd spelling of a flag",
    async (program) => {
      const steps = await stepsOf(`${program} a.yaml -x POST -it=true`);

      expect(steps.map(({ kind }) => kind).sort()).toEqual([
        "old-flag-left",
        program.includes("-p") ? "pinned-package" : "removed-option",
        program.includes("-p") ? "removed-option" : "versioned-command",
      ]);
    },
  );

  it("a flag in a variable after a pinned version is named with the version", async () => {
    const steps = await stepsOf(`F=-it\nnpx ${NAME}@7 a.yaml $F`);

    expect(steps).toContainEqual(
      expect.objectContaining({ kind: "versioned-command", flags: ["-it"] }),
    );
  });

  it.each([`npx -p ${NAME}@7 tsc -it`, "npx openapi-fetch@0.13 -it", `docker run -it ${NAME}@7`])(
    "%s says nothing of the flags of another program",
    async (command) => {
      const steps = await stepsOf(command);

      expect(JSON.stringify(steps)).not.toContain("-it");
    },
  );
});
