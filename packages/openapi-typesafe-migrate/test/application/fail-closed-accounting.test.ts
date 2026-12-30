import { describe, expect, it } from "vitest";
import { longOptionsOf } from "../../src/application/long-option-accounting.js";
import { LONG_OPTION_RENAMES } from "../../src/domain/package-names.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The accounting of ADR-048, "Fail closed", stage (b): both halves of a mix in the final texts.
 * The cases are the design review's silent inputs: an old name a step at another value of the
 * same file hid, old flags on calls of a renamed script or target in a text no reader models,
 * a long option in an options object, and text files read for command shape.
 */

const DEPENDENCIES = { devDependencies: { "openapi-typescript": "^7" } };
const MANIFEST = `${JSON.stringify(DEPENDENCIES, null, 2)}\n`;
const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ ...DEPENDENCIES, scripts }, null, 2)}\n`;
const GEN = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const LEFT = "old-name-left";
const CALLER = "caller-arguments";
/** The generator between two variables that may be empty: no reader takes it for the name. */
const NAME = ["", "openapi-typescript", ""].join("$" + "{MV}");

async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

describe("migrateProject and the old names a step does not cover", () => {
  it("migrateProject reports the old name of a script that a step at another script hides", async () => {
    const scripts = { a: "openapi-typescript a.yaml $F", b: "zz-run --cmd=openapi-typescript" };

    const { steps } = await migrated({ "package.json": manifest(scripts) });

    expect(steps).toContainEqual({ kind: LEFT, location: "package.json:7" });
  });

  it("migrateProject reports a JavaScript template that runs the old name", async () => {
    const script = `execSync(\`npx openapi-typescript a.yaml \${process.argv.slice(2).join(' ')}\`);\n`;

    const { steps } = await migrated({ "gen.mjs": script });

    expect(steps).toEqual([{ kind: LEFT, location: "gen.mjs:1" }]);
  });

  it.each([
    ["a command list", "run.txt", "npx openapi-typescript a.yaml -o x.ts\n"],
    [
      "a CMake list",
      "CMakeLists.txt",
      "add_custom_command(COMMAND npx openapi-typescript a.yaml)\n",
    ],
  ])("migrateProject reports the old name in %s", async (_, path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps).toEqual([{ kind: LEFT, location: `${path}:1` }]);
  });

  // The first is a case of the shell fuzz (seed 20270102, kind nested), made small.
  it.each([
    [
      "a make eval",
      "Makefile",
      "$(eval $$(eval gen: ; echo `npx '$$$${MV}openapi-typescript$$$${MV}' a.yaml -it`))\n",
      1,
    ],
    ["a recipe", "Makefile", `gen:\n\techo \`npx '${NAME}' a.yaml\`\n`, 2],
    ["a script", "gen.sh", `echo \`npx '${NAME}' a.yaml\`\n`, 1],
  ])("migrateProject reports a run whose output %s prints", async (_, path, text, line) => {
    const { files, steps } = await migrated({ [path]: text });

    expect(files[path]).toBe(text);
    expect(steps).toEqual([{ kind: LEFT, location: `${path}:${line}` }]);
  });

  it("migrateProject gives no step for a text in quotes that a script prints", async () => {
    const { steps } = await migrated({ "gen.sh": `echo 'npx ${NAME} a.yaml'\n` });

    expect(steps).toEqual([]);
  });

  it.each([
    ["prose", "notes.txt", "openapi-typescript is used to make the types\n"],
    ["a package list", "deps.txt", "openapi-fetch\nopenapi-typescript\n"],
  ])("migrateProject gives no step for %s in a text file", async (_, path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps).toEqual([]);
  });
});

describe("migrateProject and old flags on calls of what it renamed", () => {
  it.each([
    ["a Markdown code span", "CONTRIBUTING.md", "Run `npm run gen -- -it` for immutable types.\n"],
    ["a Tiltfile", "Tiltfile", "local('npm run gen -- -it')\n"],
    ["a Jenkinsfile", "Jenkinsfile", "pipeline { steps { sh 'npm run gen -- -it' } }\n"],
  ])(
    "migrateProject gives a step where %s passes -it to a renamed script",
    async (_, path, text) => {
      const { steps } = await migrated({ "package.json": GEN, [path]: text });

      expect(steps).toContainEqual({ kind: CALLER, location: `${path}:1` });
    },
  );

  it("migrateProject gives a step where a Procfile sets a renamed recipe's variable", async () => {
    const makefile = "F = --enum\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n";

    const { steps } = await migrated({ Makefile: makefile, Procfile: "gen: make gen F=-it\n" });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:1" }]);
  });

  it.each([
    ["npm without --", "Jenkinsfile", "sh 'npm run gen -it'\n"],
    ["prose of a document", "CONTRIBUTING.md", "Run npm run gen -- -it for immutable types.\n"],
    ["a script whose generator gets no words", "Jenkinsfile", "sh 'npm run b -- -it'\n"],
  ])("migrateProject gives no step for %s", async (_, path, text) => {
    const scripts = manifest({
      gen: "openapi-typescript a.yaml",
      b: "openapi-typescript a.yaml && echo",
    });

    const { steps } = await migrated({ "package.json": scripts, [path]: text });

    expect(steps).toEqual([]);
  });

  // The net is for texts no reader models: a CI config's reader follows `cd web` itself.
  it("migrateProject leaves the calls of a file its own reader read", async () => {
    const run = "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n";
    const workflow = `${run}          cd web\n          npm run gen -- -it\n`;
    const web = manifest({ gen: "npx other" });

    const { steps } = await migrated({
      "package.json": GEN,
      "web/package.json": web,
      ".github/workflows/a.yml": workflow,
    });

    expect(steps).toEqual([]);
  });
});

describe("migrateProject and where the accounting places a mention", () => {
  it.each([
    ["glued to an expansion", ": <<'EOF'\nopenapi-typescript$(V) a.yaml -it\nEOF\n", 2],
    ["in a word that spans lines", "A=(x\nnpx openapi-typescript a.yaml\n", 2],
  ])("migrateProject gives the step of a name %s at its own line", async (_, script, line) => {
    const { steps } = await migrated({ "gen.sh": script });

    expect(steps.map(({ location }) => location)).toEqual([`gen.sh:${line}`]);
  });

  it("migrateProject counts the step a reader gives at the start of the name's word", async () => {
    const justfile = 'gen:\n    x=$(npx \\\\\n      "openapi-typescript" a.yaml); echo "$x"\n';

    const { steps } = await migrated({ justfile });

    expect(steps.map(({ location }) => location)).toEqual(["justfile:2"]);
  });

  it.each([
    [
      "an OpenAPI document",
      "api.yaml",
      "openapi: 3.1.0\nx-example:\n  command: npx openapi-typescript a.yaml\n",
    ],
    ["a script that echoes the name", "package.json", manifest({ a: "echo openapi-typescript" })],
    ["a here-document a cat prints", "gen.sh", "cat <<EOF\nnpx openapi-typescript a.yaml\nEOF\n"],
  ])("migrateProject gives no step for %s", async (_, path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps).toEqual([]);
  });

  it.each([
    ["a shell", "sh <<EOF\nnpx openapi-typescript a.yaml\nEOF\n"],
    ["a file a cat writes", "cat > b.sh <<EOF\nnpx openapi-typescript a.yaml\nEOF\n"],
    ["a cat piped on", "cat <<EOF | sh\nnpx openapi-typescript a.yaml\nEOF\n"],
    ["a cat that runs its substitution", "cat <<EOF\n$(npx openapi-typescript a.yaml)\nEOF\n"],
  ])("migrateProject reports a here-document of %s in a data value", async (_, script) => {
    const { steps } = await migrated({ "tasks.json": `${JSON.stringify({ run: script })}\n` });

    expect(steps).toEqual([{ kind: LEFT, location: "tasks.json:1" }]);
  });
});

describe("migrateProject and the long options of the old generator", () => {
  it("migrateProject reports the v6 option names of an options object in another file", async () => {
    const options = "export const options = { immutableTypes: true, supportArrayLength: true };\n";

    const { steps } = await migrated({ "options.ts": options });

    expect(steps).toEqual([
      { kind: "old-flag-left", location: "options.ts:1" },
      { kind: "old-flag-left", location: "options.ts:1" },
    ]);
  });

  it("migrateProject reports a long option in a data file but not in a document", async () => {
    const { steps } = await migrated({
      "ci.yml": "args: --immutable-types\n",
      "README.md": "We used to pass --immutable-types.\n",
    });

    expect(steps).toEqual([{ kind: "old-flag-left", location: "ci.yml:1" }]);
  });

  it("longOptionsOf finds each long option of LONG_OPTION_RENAMES in its usual places", () => {
    const options = [...LONG_OPTION_RENAMES.keys()];
    const line = options.map((option, index) => (index % 2 ? `${option}=1` : `{${option}:`));

    const found = longOptionsOf(line.join(" "));

    expect([...found]).toEqual(options);
  });

  it.each(["--immutable-types-x", "x-immutableTypes", "--immutable", "supportArrayLengths"])(
    "longOptionsOf finds no long option in %s",
    (line) => {
      expect([...longOptionsOf(line)]).toEqual([]);
    },
  );
});
