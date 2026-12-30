import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { fileMigrationFor } from "../../src/application/file-migrations.js";
import { SourceTooDeepError } from "../../src/application/ports.js";
import { NO_SOURCED_SCRIPTS } from "../../src/application/sourced-scripts.js";
import { NO_YAML_REACH } from "../../src/application/yaml-file-reach.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

const scanner = new QuotedStringScanner();
// The document readers are pure parsers, so the tests read configs with the real ones.

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const context = {
  version: "1.0.0",
  catalogs: NO_CATALOG_PLAN,
  manifests: [],
  aliases: [],
  apiDescriptionParts: new Set<string>(),
  yamlReach: NO_YAML_REACH,
  makefiles: makefileMigrator(NO_CALLED_MAKEFILES),
  linkedFiles: new Set<string>(),
  keptBodies: new Map(),
  heldValues: new Map(),
  sourcedScripts: NO_SOURCED_SCRIPTS,
  rewriter: new StubCallbackRewriter(),
  scanner,
  readers,
};

describe("fileMigrationFor", () => {
  it.each([
    "package.json",
    "apps/web/package.json",
    "pnpm-workspace.yaml",
    ".yarnrc.yml",
    "packages/a/package.yaml",
    "deno.json",
    "apps/api/deno.jsonc",
    "import_map.json",
    "src/a.ts",
    "src/a.vue",
    "scripts/gen.sh",
    ".github/workflows/ci.yml",
    "Makefile",
    "justfile",
    "Justfile",
    "docker/Dockerfile",
    "build/rules.mk",
    ".husky/pre-commit",
    "apps/web/.husky/pre-push",
    "apps/api/project.json",
    "deno.json",
    "tools/deno.jsonc",
    ".github/dependabot.yml",
    "package.yaml",
    "nx.json",
    ".lintstagedrc",
    ".lintstagedrc.json",
    ".lintstagedrc.yml",
    ".simple-git-hooks.json",
    "Taskfile.dist.yaml",
    ".pre-commit-config.yaml",
    "docs/guide.mdx",
    ".env",
    "app/.env.local",
  ])("fileMigrationFor has a migration for %s", (path) => {
    expect(fileMigrationFor(path)).toBeTypeOf("function");
  });

  it.each([
    "README.md",
    "src/a.json",
    "LICENSE",
    "a.d",
    "pnpm-lock.yaml",
    "app/yarn.lock",
    ".husky/_/pre-commit",
  ])("fileMigrationFor has no migration for %s", (path) => {
    expect(fileMigrationFor(path)).toBeUndefined();
  });

  it("fileMigrationFor joins the findings of the specifier rename and the rewriter", () => {
    const rewriter = new StubCallbackRewriter({
      "a.ts": {
        text: "rewritten",
        changes: [{ kind: "transform-rewritten", line: 2 }],
        manualSteps: [{ kind: "legacy-callback", line: 3, callback: "postTransform" }],
      },
    });
    const migrate = fileMigrationFor("a.ts");

    const migration = migrate?.('import "openapi-fetch/x";', "a.ts", { ...context, rewriter });

    expect(migration?.text).toBe("rewritten");
    expect(migration?.changes.map((change) => change.kind)).toEqual([
      "specifier-renamed",
      "transform-rewritten",
    ]);
    expect(migration?.manualSteps.map((step) => step.kind)).toEqual([
      "deep-import",
      "legacy-callback",
    ]);
  });

  it("fileMigrationFor migrates the catalogs of pnpm-workspace.yaml, not its commands", () => {
    const migration = fileMigrationFor("pnpm-workspace.yaml")?.(
      "catalog:\n  openapi-fetch: 1.0.0\n",
      "pnpm-workspace.yaml",
      context,
    );

    expect(migration?.text).toBe("catalog:\n  openapi-typesafe-fetch: 1.0.0\n");
  });

  it("fileMigrationFor migrates only the commands of a YAML file, not its other values", () => {
    const text = "info:\n  description: openapi-typescript\nrun: openapi-typescript a\n";

    const migration = fileMigrationFor("api.yaml")?.(text, "api.yaml", context);

    expect(migration?.text).toBe(
      "info:\n  description: openapi-typescript\nrun: openapi-typesafe a\n",
    );
  });

  it("fileMigrationFor renames every package of a Dependabot config", () => {
    const migration = fileMigrationFor(".github/dependabot.yml")?.(
      "- dependency-name: openapi-fetch\n",
      ".github/dependabot.yml",
      context,
    );

    expect(migration?.text).toBe("- dependency-name: openapi-typesafe-fetch\n");
  });

  it("fileMigrationFor migrates the commands of husky hooks, Nx projects and Deno tasks", () => {
    const run = (path: string, text: string): string | undefined =>
      fileMigrationFor(path)?.(text, path, context).text;

    expect(run(".husky/pre-commit", "npx openapi-typescript a\n")).toBe("npx openapi-typesafe a\n");
    expect(run("project.json", '{"targets":{"g":{"command":"openapi-typescript a"}}}')).toBe(
      '{"targets":{"g":{"command":"openapi-typesafe a"}}}',
    );
    expect(run("deno.json", '{"tasks":{"g":"deno run npm:openapi-typescript a"}}')).toBe(
      '{"tasks":{"g":"deno run npm:openapi-typesafe a"}}',
    );
    expect(run("package.yaml", "scripts:\n  g: openapi-typescript a\n")).toBe(
      "scripts:\n  g: openapi-typesafe a\n",
    );
  });

  it("fileMigrationFor reports a patch file of an old package and keeps it", () => {
    const text = "diff --git a/node_modules/openapi-fetch/dist/index.js\n";
    const path = "patches/openapi-fetch+0.13.0.patch";

    const migration = fileMigrationFor(path)?.(text, path, context);

    expect(migration).toEqual({
      text,
      changes: [],
      manualSteps: [
        { kind: "old-package-patch", name: "openapi-fetch", to: "openapi-typesafe-fetch" },
      ],
    });
    expect(fileMigrationFor("patches/left-pad+1.0.0.patch")).toBeUndefined();
  });

  it("fileMigrationFor reports the Jest patterns of jest.config files and no others", () => {
    const script = 'module.exports = { moduleNameMapper: { "^openapi-fetch$": "m" } };\n';
    const json = '{ "moduleNameMapper": { "^openapi-fetch$": "m" } }\n';
    // The strings of a config are values, not module specifiers.
    const valueScanner = new QuotedStringScanner({ isModuleSpecifier: false });
    const kinds = (path: string, text: string) =>
      fileMigrationFor(path)?.(text, path, { ...context, scanner: valueScanner }).manualSteps.map(
        (step) => step.kind,
      );

    expect(kinds("jest.config.cjs", script)).toEqual(["pattern-names-package"]);
    expect(kinds("jest.config.json", json)).toEqual(["pattern-names-package"]);
    expect(kinds("vite.config.cjs", script)).toEqual([]);
  });

  it("fileMigrationFor reads each command config by the keys of its tool", () => {
    const run = (path: string, text: string): string | undefined =>
      fileMigrationFor(path)?.(text, path, context).text;
    const yamlHooks = "'*.yaml': openapi-typescript a\n";
    const jsonHooks = '{"pre-commit":"openapi-typescript a"}';

    expect(run(".lintstagedrc", yamlHooks)).toBe("'*.yaml': openapi-typesafe a\n");
    expect(run(".lintstagedrc.yaml", yamlHooks)).toBe("'*.yaml': openapi-typesafe a\n");
    expect(run(".lintstagedrc.json", jsonHooks)).toBe('{"pre-commit":"openapi-typesafe a"}');
    expect(run("simple-git-hooks.json", jsonHooks)).toBe('{"pre-commit":"openapi-typesafe a"}');
    expect(run("nx.json", '{"targetDefaults":{"g":{"command":"openapi-typescript a"}}}')).toBe(
      '{"targetDefaults":{"g":{"command":"openapi-typesafe a"}}}',
    );
    expect(run("taskfile.yml", "tasks:\n  g:\n    cmd: openapi-typescript a\n")).toBe(
      "tasks:\n  g:\n    cmd: openapi-typesafe a\n",
    );
    expect(run("Taskfile.dist.yml", "tasks:\n  g:\n    cmds: [openapi-typescript a]\n")).toBe(
      "tasks:\n  g:\n    cmds: [openapi-typesafe a]\n",
    );
    expect(run(".pre-commit-config.yml", "- entry: openapi-typescript a\n")).toBe(
      "- entry: openapi-typesafe a\n",
    );
  });

  it("fileMigrationFor migrates a deno.jsonc with comments in place", () => {
    const text = '{\n  // generate the API types\n  "tasks": { "g": "openapi-typescript a" },\n}\n';

    const migration = fileMigrationFor("deno.jsonc")?.(text, "deno.jsonc", context);

    expect(migration?.text).toBe(text.replace("openapi-typescript a", "openapi-typesafe a"));
  });

  it.each([
    ["project.json", '{ "targets": { "g": "openapi-typescript" '],
    ["ci.yml", "run: 'openapi-typescript a\n"],
    ["package.yaml", "scripts: [openapi-typescript\n"],
    [".github/dependabot.yml", "- dependency-name: 'openapi-fetch\n"],
  ])("fileMigrationFor reports a broken %s that names an original package", (path, text) => {
    expect(fileMigrationFor(path)?.(text, path, context)).toMatchObject({
      text,
      changes: [],
      manualSteps: [{ kind: "config-unreadable", position: { line: expect.any(Number) } }],
    });
  });

  it("fileMigrationFor reports a package.json5 that names an original package, unchanged", () => {
    const text = "{\n  dependencies: { 'openapi-fetch': '^0.13.0' },\n}\n";

    expect(fileMigrationFor("package.json5")?.(text, "package.json5", context)).toEqual({
      text,
      changes: [],
      manualSteps: [{ kind: "manifest-not-read" }],
    });
  });

  it("fileMigrationFor leaves a package.json5 that names no original package", () => {
    const text = "{ dependencies: { 'other': '^1.0.0' } }\n";

    expect(
      fileMigrationFor("package.json5")?.(text, "package.json5", context)?.manualSteps,
    ).toEqual([]);
  });

  it("fileMigrationFor leaves a broken config that names no original package", () => {
    expect(fileMigrationFor("ci.yml")?.("run: 'open\n", "ci.yml", context)?.manualSteps).toEqual(
      [],
    );
  });

  it.each(["ci.yml", ".github/dependabot.yml"])(
    "fileMigrationFor does not read %s when it names no original package",
    (path) => {
      const reads: string[] = [];
      const yaml = {
        read: (text: string) => {
          reads.push(text);
          return readers.yaml.read(text);
        },
      };
      const counting = { ...context, readers: { ...readers, yaml } };
      const text = "run: npx openapi-typesafe a.yaml\n";

      const migrated = fileMigrationFor(path)?.(text, path, counting);

      expect(migrated).toEqual({ text, changes: [], manualSteps: [] });
      expect(reads).toEqual([]);
    },
  );

  it("fileMigrationFor reports source strings that run the generator", () => {
    const migration = fileMigrationFor("gen.ts")?.(
      'execSync("openapi-typescript a.yaml");\n',
      "gen.ts",
      { ...context, scanner: new QuotedStringScanner({ isModuleSpecifier: false }) },
    );

    expect(migration?.manualSteps).toEqual([
      { kind: "command-string", line: 1, to: "openapi-typesafe a.yaml" },
    ]);
  });

  it.each([
    [".yarnrc.yml", "catalog:\n  openapi-fetch: ^0.13.0\n", "openapi-typesafe-fetch: ^1.0.0"],
    ["package.yaml", "dependencies:\n  openapi-fetch: ^0.13.0\n", "openapi-typesafe-fetch: ^1.0.0"],
    ["deno.json", '{ "imports": { "openapi-fetch": "npm:openapi-fetch@0.13" } }', "typesafe"],
  ])(
    "fileMigrationFor migrates %s as a structured file, not as commands",
    (path, text, renamed) => {
      const migrate = fileMigrationFor(path);

      expect(migrate?.(text, path, context).text).toContain(renamed);
    },
  );

  it.each([
    [".gitlab-ci.yml", "variables: { GEN: npx openapi-typescript }\n"],
    ["Taskfile.yml", "vars: { GEN: npx openapi-typescript }\n"],
    ["ci.azure-pipelines.yml", "variables: [{ name: GEN, value: npx openapi-typescript }]\n"],
  ])("fileMigrationFor reads the variables of %s by its file kind", (path, text) => {
    const migrate = fileMigrationFor(path);

    expect(migrate?.(text, path, context).text).toContain("npx openapi-typesafe");
  });
});

describe("fileMigrationFor and a source file too deep for the parser", () => {
  const tooDeep = {
    commands: () => [],
    scan: (): never => {
      throw new SourceTooDeepError("deep.ts");
    },
  };

  it("fileMigrationFor gives a source file that names an old package a step to migrate by hand", () => {
    const text = 'import "openapi-fetch";';

    const migration = fileMigrationFor("deep.ts")?.(text, "deep.ts", {
      ...context,
      scanner: tooDeep,
    });

    expect(migration).toEqual({
      text,
      changes: [],
      manualSteps: [{ kind: "config-unreadable", position: undefined }],
    });
  });

  it("fileMigrationFor keeps another error of the parser", () => {
    const broken = {
      commands: () => [],
      scan: (): never => {
        throw new TypeError("broken");
      },
    };

    expect(() => fileMigrationFor("a.ts")?.("x", "a.ts", { ...context, scanner: broken })).toThrow(
      TypeError,
    );
  });
});
