import { describe, expect, it } from "vitest";
import { makeArguments, makeFor, migratedMakefile } from "../support/gnu-make.js";

/**
 * The file cases of the twenty-fifth review (ADR-048, twenty-seventh review): Makefile
 * variables that rule headers name in more ways, anchored YAML command lists, names written
 * with escapes, TOML strings of every form, `$GITHUB_ENV` writes the tool cannot read, find
 * expressions, and a function redefined before its call.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const OLD_LINE = "npx openapi-typescript a.yaml -it\n";
const NEW_LINE = "npx openapi-typesafe a.yaml --immutable\n";
const COMMANDS = "ci/cmds.txt";
const WORKFLOW = ".github/workflows/a.yml";
const OLD_WITH_NEW_FLAG = "openapi-typescript a.yaml --immutable";
const NEW_WITH_OLD_FLAG = "openapi-typesafe a.yaml -it";

/** A workflow whose job runs `steps`, each a YAML item of the steps list. */
const workflow = (...steps: readonly string[]): string =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${steps.map((step) => `      - ${step}\n`).join("")}`;

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

/** The class guard of a half rename: a name and its flags never change apart. */
function expectNoHalfRename(text: string | undefined): void {
  expect(text).not.toContain(NEW_WITH_OLD_FLAG);
  expect(text).not.toContain(OLD_WITH_NEW_FLAG);
}

describe("migrateProject and Makefile variables that rule headers name", () => {
  // The class guard: whatever way a header names the variable, the value is not renamed apart
  // from the literal rule that names the same file, and the recipe keeps its flags.
  it.each([
    ["an indirect value", "N = openapi-typescript\nM = $(N)\ngen: $(M)\n"],
    ["a substitution reference", "N = openapi-typescript\ngen: $(N:%=%)\n"],
    ["an eval", "N = openapi-typescript\n$(eval gen: $(N))\ngen:\n"],
    ["a computed name", "X = N\nN = openapi-typescript\ngen: $($(X))\n"],
    ["an append", "N = x\nN += openapi-typescript\ngen: $(N)\n"],
  ])("migrateProject keeps %s and gives a step", async (_, head) => {
    const makefile = `${head}\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n`;

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe(makefile);
    expect(steps.some(({ kind }) => kind === "old-name-in-command")).toBe(true);
  });

  it("migrateProject reads a value of an included file that a header names", async () => {
    const makefile = "include vars.mk\ngen: $(N)\n\tnpx $< a.yaml -it\n";
    const files = { Makefile: makefile, "vars.mk": "N = openapi-typescript\n" };

    const { files: after, steps } = await migrated(files);

    expect(after["vars.mk"]).toBe(files["vars.mk"]);
    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "vars.mk:1" });
  });

  it("migrateProject names the header of another file that writes the kept name", async () => {
    const makefile =
      "include vars.mk\ngen: $(N)\n\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n";
    const files = { Makefile: makefile, "vars.mk": "N = openapi-typescript\n" };

    const { steps } = await migrated(files);

    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "Makefile:4" });
  });

  it("migrateProject names the recipe line that runs a name a caller sets", async () => {
    const files = {
      "package.json": JSON.stringify({ scripts: { gen: "make gen N=openapi-typescript" } }),
      Makefile: "gen: $(N)\n\tnpx $< a.yaml -it\n",
    };

    const { steps } = await migrated(files);

    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "Makefile:2" });
  });

  it("migrateProject names the caller line that sets a value the recipe reads", async () => {
    const files = {
      "package.json": JSON.stringify({ scripts: { gen: "make gen ARGS=-it" } }),
      Makefile: "gen:\n\tnpx openapi-typescript a.yaml $(ARGS)\n",
    };

    const { steps } = await migrated(files);

    expect(steps.map(({ kind }) => kind)).toContain("outside-make-value");
    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "Makefile:2" });
  });
});

/** A run of the stubs with one name and the other's flag: the migration split a command. */
const HALF_RUN_RES = [
  /RUN npx \[openapi-typesafe\].*\[-it\]/,
  /RUN npx \[openapi-typescript\].*\[--immutable\]/,
];

/** Files where a rule header names a kept value and recipe lines read it in other ways. */
const FROZEN_CASES: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "a renamed program beside an automatic variable",
    {
      Makefile:
        "N = openapi-typescript\nGEN = npx openapi-typescript\ngen: $(N)\n\t$(GEN) $< -it\nopenapi-typescript:\n\t@true\n",
    },
  ],
  [
    "a program two rules share",
    {
      Makefile:
        "N = openapi-typescript\nGEN = npx openapi-typescript\ngen: $(N) b\n\t$(GEN) $< -it\nopenapi-typescript:\n\t@true\nb:\n\t$(GEN) b.yaml -it\n",
    },
  ],
  [
    "a continued recipe line",
    {
      Makefile:
        "N = openapi-typescript\ngen: $(N)\n\tnpx $(N) a.yaml \\\n\t  -it\nopenapi-typescript:\n\t@true\n",
    },
  ],
  [
    "a program of an included file",
    {
      Makefile: "include vars.mk\ngen: $(N)\n\t$(GEN) $< -it\nopenapi-typescript:\n\t@true\n",
      "vars.mk": "N = openapi-typescript\nGEN = npx openapi-typescript\n",
    },
  ],
  [
    "flags in a value",
    {
      Makefile:
        "N = openapi-typescript\nF = -it\ngen: $(N) b\n\tnpx $(N) a.yaml $(F)\nopenapi-typescript:\n\t@true\nb:\n\tnpx openapi-typescript b.yaml $(F)\n",
    },
  ],
];

describe("migrateProject and recipe lines that read a value a rule header names", () => {
  // The class guard of the round 25 fix, against the GNU make oracle: a line that runs a kept
  // value keeps every word it reads, so no program or flag changes apart from it.
  it.for(FROZEN_CASES)("migrateProject runs no half rename for %s", async ([, files], context) => {
    const make = makeFor(context);
    const { files: after, steps } = await migrated(files);

    const output = makeArguments(make, { files: after, goal: "gen" }).stdout;

    for (const half of HALF_RUN_RES) {
      expect(output).not.toMatch(half);
    }
    expect(output).toContain("RUN npx");
    expect(steps.length).toBeGreaterThan(0);
  });

  it("migrateProject still renames a program the kept rule does not run", async () => {
    const makefile =
      "N = openapi-typescript\nGEN = npx openapi-typescript\ngen: $(N)\n\t@true\nopenapi-typescript:\n\t@true\nb: a.yaml\n\t$(GEN) $< -it\n";

    const { files } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toContain("GEN = npx openapi-typesafe\n");
    expect(files.Makefile).toContain("\t$(GEN) $< --immutable\n");
  });
});

describe("migrateProject and command lists of data files", () => {
  // The class guard of exec-form lists: the items are one command, never renamed one by one.
  it.each([
    [
      "an alias of an anchored list",
      "base: &cmd [npx, openapi-typescript, a.yaml, -it]\njob:\n  run: *cmd\n",
    ],
    ["a block list", "run:\n  - npx\n  - openapi-typescript\n  - a.yaml\n  - -it\n"],
  ])("migrateProject keeps %s whole and gives a step", async (_, text) => {
    const { files, steps } = await migrated({ "deploy/app.yaml": text });

    expect(files["deploy/app.yaml"]).toBe(text);
    expect(steps.length).toBeGreaterThan(0);
  });

  // The class guard of escapes: a name its format decodes is the name.
  it.each([
    ["tools/run.json", '{"cmd": ["npx", "openapi-typ\\u0065script", "a.yaml"]}\n'],
    ["deploy/app.yaml", 'cmd: ["npx", "openapi-typ\\x65script", "a.yaml"]\n'],
    ["fly.toml", '[p]\ngen = ["npx", "openapi-typ\\u0065script", "a.yaml"]\n'],
    ["fly.toml", '[p]\ngen = ["""npx""", """openapi-typescript""", "a.yaml"]\n'],
    ["fly.toml", "[p]\ngen = ['''npx''', '''openapi-typescript''', 'a.yaml']\n"],
    ["deploy/job.yaml", 'cmd: "npx openapi-typ\\x65script a.yaml"\n'],
  ])("migrateProject gives a step for the command of %s %j", async (path, text) => {
    const { files, steps } = await migrated({ [path]: text });

    const location = `${path}:${text.split("\n").length - 1}`;
    expect(files[path]).toBe(text);
    expect(steps.map((step) => step.location)).toContain(location);
  });

  it("migrateProject reads a TOML list of names as data", async () => {
    const { steps } = await migrated({
      "fly.toml": 'deps = ["openapi-typescript", "openapi-fetch"]\n',
    });

    expect(steps).toEqual([]);
  });
});

describe("migrateProject and writes to environment files the tool cannot read", () => {
  // The class guard: a write whose value the tool does not read gives a step, never silence.
  it.each([
    "echo C=npx openapi-typescript a.yaml -it >> $GITHUB_ENV",
    'echo -e "C=npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"',
    `printf '%s=%s\\n' C "npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"`,
    'printf "C=npx openapi-typescript a.yaml -it\\n" >> "$GITHUB_ENV"',
    '|\n          cat >> "$GITHUB_ENV" <<EOF\n          C=npx openapi-typescript a.yaml -it\n          EOF',
    '|\n          cat >> "$GITHUB_ENV" <<EOF\n          C<<X\n          npx openapi-typescript a.yaml -it\n          X\n          EOF',
    '|\n          exec >> "$GITHUB_ENV"\n          echo "C=npx openapi-typescript a.yaml -it"',
    'echo "C=npx openapi-typescript a.yaml -it" | sudo tee -a "$GITHUB_ENV"',
    '|\n          D=$(openssl rand -hex 8)\n          echo "C<<$D" >> "$GITHUB_ENV"\n          echo "npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"\n          echo "$D" >> "$GITHUB_ENV"',
  ])("migrateProject gives a step or a whole rename for run: %s", async (run) => {
    const text = workflow(`run: ${run}`, "run: $C");

    const { files, steps } = await migrated({ [WORKFLOW]: text });

    const after = files[WORKFLOW];
    expect(steps.length > 0 || after?.includes("openapi-typesafe a.yaml --immutable")).toBe(true);
    expectNoHalfRename(after);
  });

  it("migrateProject gives a step for a here-document into $GITHUB_OUTPUT", async () => {
    const run =
      '|\n          cat >> "$GITHUB_OUTPUT" <<EOF\n          cmd=npx openapi-typescript a.yaml -it\n          EOF';
    const text = workflow(`id: c\n        run: ${run}`, `run: \${{ steps.c.outputs.cmd }}`);

    const { steps } = await migrated({ [WORKFLOW]: text });

    expect(steps).toContainEqual({ kind: "old-name-in-command", location: `${WORKFLOW}:9` });
  });

  it("migrateProject reads a here-document into the step summary as text", async () => {
    const run =
      '|\n          cat >> "$GITHUB_STEP_SUMMARY" <<EOF\n          ran npx openapi-typescript a.yaml -it\n          EOF';

    const { steps } = await migrated({ [WORKFLOW]: workflow(`run: ${run}`) });

    expect(steps).toEqual([]);
  });
});

describe("migrateProject and find expressions", () => {
  const twoFiles = { [COMMANDS]: OLD_LINE, "ci/a.txt": "echo a\n" };

  it.each([
    "find ci \\( -name a.txt -o -name cmds.txt \\) -exec bash {} \\;",
    "find ci -name a.txt -o -name cmds.txt -exec bash {} \\;",
    "find ci -name a.txt -exec cat {} \\; -o -name cmds.txt -exec bash {} \\;",
  ])("migrateProject reads the file that %s runs as shell", async (line) => {
    const { files } = await migrated({ "gen.sh": `${line}\n`, ...twoFiles });

    expect(files[COMMANDS]).toBe(NEW_LINE);
  });

  // The class guard: names the tool cannot read give each file under the folders a step.
  it.each([
    "find ci -type f -not -name keep.txt -exec bash {} \\;",
    "find ci -type f ! -name keep.txt -exec bash {} \\;",
    "find ci -iname CMDS.TXT -exec bash {} \\;",
  ])("migrateProject gives a step for the files that %s may run", async (line) => {
    const { files, steps } = await migrated({ "gen.sh": `${line}\n`, [COMMANDS]: OLD_LINE });

    expect(files[COMMANDS]).toBe(OLD_LINE);
    expect(steps).toContainEqual({ kind: "old-name-left", location: `${COMMANDS}:1` });
  });

  it("migrateProject leaves a file of a folder a find does not search", async () => {
    const files = {
      "gen.sh": "find tools -name cmds.txt -exec bash {} \\;\n",
      [COMMANDS]: OLD_LINE,
    };

    const { files: after, steps } = await migrated({ ...files, "tools/cmds.txt": "echo ok\n" });

    // Not run, so not renamed; its command-shaped line is still reported (ADR-048, "Fail
    // closed": a text file is read for command shape).
    expect(after[COMMANDS]).toBe(OLD_LINE);
    expect(steps).toEqual([{ kind: "old-name-left", location: `${COMMANDS}:1` }]);
  });
});

describe("migrateProject and a function redefined before its call", () => {
  it("migrateProject gives no caller step for a call of a later definition", async () => {
    const script = 'gen() { npx openapi-typescript a.yaml "$@"; }\ngen() { echo "$@"; }\ngen -it\n';
    const files = {
      "package.json": JSON.stringify({ scripts: { gen: "bash ci/run.sh" } }),
      "ci/run.sh": script,
    };

    const { steps } = await migrated(files);

    expect(steps.map(({ kind }) => kind)).not.toContain("caller-arguments");
  });

  it("migrateProject keeps the caller step of a definition made in a branch", async () => {
    const script = [
      'gen() { npx openapi-typescript a.yaml "$@"; }',
      'if [ -n "$CI" ]; then gen() { echo "$@"; }; fi',
      "gen -it",
      "",
    ].join("\n");
    const files = {
      "package.json": JSON.stringify({ scripts: { gen: "bash ci/run.sh" } }),
      "ci/run.sh": script,
    };

    const { files: after, steps } = await migrated(files);

    const isStepped = steps.some(({ kind }) => kind === "caller-arguments");
    expect(isStepped || after["ci/run.sh"]?.includes("--immutable")).toBe(true);
  });
});
