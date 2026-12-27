import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * A set is closed only where the tool earned it (ADR-048, round 27): every caller site's words
 * were read, every write of a variable named its variable, and every reader of an exported value
 * was seen. A caller, a writer or a reader the tool does not understand leaves the set open: the
 * body or value keeps its name with a step, or is renamed with one, never renamed in silence.
 */

const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";

/** The project after the migration, with its steps. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile(files, {});
  return { files: result.files, steps: result.allSteps };
}

describe("migrateProject and callers that append words", () => {
  it.each([
    ["xargs", "echo -it | xargs bash gen.sh\n"],
    ["parallel", "parallel bash gen.sh ::: -it\n"],
    ["find -exec +", "find . -name '*.yaml' -exec bash gen.sh {} +\n"],
  ])("migrateProject reads a call through %s as open words", async (_name, caller) => {
    const result = await migrated({ "gen.sh": `npx ${OLD_NAME} a.yaml "$@"\n`, "ci.sh": caller });

    expect(result.steps).toContainEqual(
      expect.objectContaining({ kind: "caller-arguments", location: "ci.sh:1" }),
    );
  });

  it("migrateProject renames a body whose one caller writes all its words", async () => {
    const result = await migrated({
      "gen.sh": `npx ${OLD_NAME} a.yaml "$@"\n`,
      "ci.sh": "bash gen.sh --redocly r.yaml\n",
    });

    expect(result.files["gen.sh"]).toBe(`npx ${NEW_NAME} a.yaml "$@"\n`);
  });
});

describe("migrateProject and writes to a computed name", () => {
  it.each([
    ['declare "$NAME=-it"'],
    ['export "$NAME=-it"'],
    ['local "$NAME=-it"'],
    ['printf -v "$NAME" %s -it'],
    ['read -r "$NAME" <<< -it'],
  ])("migrateProject reads %s as a write to every name", async (write) => {
    const script = [
      "#!/usr/bin/env bash",
      "NAME=F",
      "F=--enum",
      write,
      `npx ${OLD_NAME} a.yaml $F`,
    ];

    const result = await migrated({ "gen.sh": `${script.join("\n")}\n` });

    expect(result.files["gen.sh"]).toContain(`npx ${OLD_NAME} a.yaml $F`);
    expect(result.steps.length).toBeGreaterThan(0);
  });

  it("migrateProject renames after a write whose name is written", async () => {
    const script = ["F=--enum", 'declare "G=-it"', `npx ${OLD_NAME} a.yaml $F`];

    const result = await migrated({ "gen.sh": `${script.join("\n")}\n` });

    expect(result.files["gen.sh"]).toContain(`npx ${NEW_NAME} a.yaml $F`);
  });
});

/** The files that export G with the generator's name, by format. */
const EXPORTERS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ["just export", { justfile: `export G := "${OLD_NAME}"\ngen:\n    bash child.sh\n` }],
  ["just set export", { justfile: `set export\nG := "${OLD_NAME}"\ngen:\n    bash child.sh\n` }],
  ["Docker ENV", { Dockerfile: `FROM node:22\nENV G=${OLD_NAME}\nRUN bash child.sh\n` }],
  ["Docker ARG", { Dockerfile: `FROM node:22\nARG G=${OLD_NAME}\nRUN bash child.sh\n` }],
  [
    "GitHub Actions env",
    {
      ".github/workflows/a.yml": `on: push\nenv:\n  G: ${OLD_NAME}\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: bash child.sh\n`,
    },
  ],
  [
    "Taskfile env",
    {
      "Taskfile.yml": `version: '3'\nenv:\n  G: ${OLD_NAME}\ntasks:\n  gen:\n    cmds:\n      - bash child.sh\n`,
    },
  ],
  [
    "Compose environment",
    {
      "docker-compose.yml": `services:\n  gen:\n    image: node:22\n    environment:\n      - G=${OLD_NAME}\n    command: node gen.js\n`,
    },
  ],
];

/** Readers of G in forms the tool has no model of: each must leave the readers open. */
const READERS: readonly (readonly [string, string])[] = [
  ["child.sh", 'npx "$G" a.yaml -it\n'],
  ["child.sh", `npx \${G:-x} a.yaml\n`],
  ["gen.js", "require('child_process').execSync(process.env.G + ' a.yaml');\n"],
  ["gen.py", "import os; os.system(os.environ['G'] + ' a.yaml')\n"],
  ["gen.bat", "%G% a.yaml\n"],
  ["gen.ps1", "& $env:G a.yaml\n"],
  ["gen.rb", "system(ENV.fetch('G'))\n"],
];

describe("migrateProject and the readers of an exported value", () => {
  for (const [format, exporter] of EXPORTERS) {
    it.each(READERS)(
      `migrateProject keeps a value of ${format} that %s reads`,
      async (path, use) => {
        const result = await migrated({ ...exporter, [path]: use });

        const [file, text] = Object.entries(exporter)[0] as [string, string];
        expect(result.files[file]).toBe(text);
        expect(result.steps).toContainEqual(
          expect.objectContaining({ kind: "value-reader", variable: "G", location: `${path}:1` }),
        );
      },
    );
  }

  it("migrateProject renames an exported value that no other text uses", async () => {
    const result = await migrated({
      justfile: `export G := "${OLD_NAME}"\ngen:\n    npx $G a.yaml\n`,
      "other.sh": "echo done\n",
    });

    expect(result.files.justfile).toContain(`export G := "${NEW_NAME}"`);
  });

  it("migrateProject reads a text that sets the name itself as no reader", async () => {
    const result = await migrated({
      Dockerfile: `FROM node:22\nENV G=${OLD_NAME}\nRUN npx $G a.yaml\n`,
      "child.sh": "G=other\n$G a.yaml\n",
    });

    expect(result.steps.some((step) => step.kind === "value-reader")).toBe(false);
  });
});

describe("migrateProject and the arguments of a just recipe", () => {
  it("migrateProject keeps a recipe line that pastes a parameter a call sets to -it", async () => {
    const result = await migrated({
      "package.json": JSON.stringify({
        devDependencies: { [OLD_NAME]: "^7" },
        scripts: { types: "just types -it" },
      }),
      justfile: `types flags='':\n    npx ${OLD_NAME} openapi.json {{ flags }}\n`,
    });

    expect(result.files.justfile).toContain(`npx ${OLD_NAME} openapi.json`);
    expect(result.steps).toContainEqual(
      expect.objectContaining({ kind: "caller-arguments", flags: ["-it"] }),
    );
  });
});

describe("migrateProject and a path to the generator's program", () => {
  const spawn = (words: string) =>
    `const { execFileSync } = require("child_process");\n` +
    `execFileSync(process.execPath, [require.resolve("${OLD_NAME}/bin/cli.js")${words}]);\n`;

  it("migrateProject keeps a path whose literal words hold an old flag", async () => {
    const result = await migrated({ "gen.js": spawn(`, "a.yaml", "-it"`) });

    expect(result.files["gen.js"]).toBe(spawn(`, "a.yaml", "-it"`));
    expect(result.steps).toContainEqual(
      expect.objectContaining({ kind: "cli-path-kept", flags: ["-it"] }),
    );
  });

  it("migrateProject renames a path whose literal words hold no old flag", async () => {
    const result = await migrated({ "gen.js": spawn(`, "a.yaml", "--redocly", "r.yaml"`) });

    expect(result.files["gen.js"]).toContain(`${NEW_NAME}/bin/cli.js`);
    expect(result.steps.some((step) => step.kind.startsWith("cli-path"))).toBe(false);
  });

  it("migrateProject renames a path run with computed words, with a step", async () => {
    const result = await migrated({ "gen.js": spawn(", ...process.argv.slice(2)") });

    expect(result.files["gen.js"]).toContain(`${NEW_NAME}/bin/cli.js`);
    expect(result.steps).toContainEqual(expect.objectContaining({ kind: "cli-path-open-words" }));
  });
});
