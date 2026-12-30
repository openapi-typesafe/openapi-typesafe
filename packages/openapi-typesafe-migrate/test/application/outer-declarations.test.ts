import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/** Old packages that only a manifest above the project declares (`--root` of one package). */

const KIND = "outer-manifest-declares";
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const GENERATOR = { devDependencies: { "openapi-typescript": "^7.0.0" } };
const SCRIPT = { scripts: { gen: "openapi-typescript a.yaml" } };
const CLIENT = 'import createClient from "openapi-fetch";\n';

/** The steps of a project below a workspace, by file. */
async function outerSteps(
  files: Readonly<Record<string, string>>,
  above: Readonly<Record<string, string>>,
) {
  const dependencies = {
    files: new InMemoryProjectFiles(files, [], {}, above),
    rewriter: new StubCallbackRewriter(),
    scanner: new QuotedStringScanner(),
    readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
    logger: new RecordingLogger(),
  };
  const result = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });
  return result.files.flatMap(({ path, manualSteps }) =>
    manualSteps.filter(({ kind }) => kind === KIND).map((step) => ({ path, step })),
  );
}

describe("migrateProject and manifests above the project", () => {
  it("migrateProject names the manifest above that declares the generator of a script", async () => {
    const steps = await outerSteps(
      { "package.json": json(SCRIPT) },
      { "../../package.json": json(GENERATOR) },
    );

    expect(steps).toEqual([
      {
        path: "package.json",
        step: { kind: KIND, manifest: "../../package.json", names: ["openapi-typescript"] },
      },
    ]);
    expect(steps.map(({ step }) => manualStepMessage(step))).toEqual([
      "../../package.json declares openapi-typescript, which this project uses under the new " +
        "name now; the tool changes no file above the project folder, so run it on the folder of " +
        "that file too, which also finds scripts there that pass old flags to this project",
    ]);
  });

  it("migrateProject names each manifest above that declares an imported package", async () => {
    const steps = await outerSteps(
      { "package.json": json({ name: "a" }), "a.ts": CLIENT },
      {
        "../../package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
        "../deno.json": json({ imports: { "openapi-fetch": "npm:openapi-fetch@^0.17" } }),
      },
    );

    expect(steps.map(({ step }) => step)).toEqual([
      { kind: KIND, manifest: "../deno.json", names: ["openapi-fetch"] },
      { kind: KIND, manifest: "../../package.json", names: ["openapi-fetch"] },
    ]);
  });

  it("migrateProject gives the step to the first changed file without a manifest", async () => {
    const above = { "../package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }) };

    const steps = await outerSteps({ "0.md": "# a\n", "a.ts": CLIENT, "b.ts": CLIENT }, above);

    expect(steps.map(({ path }) => path)).toEqual(["a.ts"]);
  });

  it.each([
    ["a package the project declares itself", { ...SCRIPT, ...GENERATOR }, GENERATOR],
    ["a package the project does not use", { name: "a" }, GENERATOR],
    ["a package under its new name", SCRIPT, { devDependencies: { "openapi-typesafe": "^1.0.0" } }],
  ])("migrateProject gives %s no such step", async (_, manifest, above) => {
    const files = { "package.json": json(manifest) };

    expect(await outerSteps(files, { "../package.json": json(above) })).toEqual([]);
  });

  it("migrateProject passes over a manifest above that it cannot parse", async () => {
    const files = { "package.json": json(SCRIPT) };

    expect(await outerSteps(files, { "../package.json": "{ openapi-typescript" })).toEqual([]);
  });
});
