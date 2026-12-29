import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * One group rule (ADR-048, "Groups of linked renames", round 27): where a caller or a reader
 * keeps an old flag with a step, the body or value it reaches keeps the old name too. A body or
 * value renamed alone would give the new generator the old flag.
 */

const OLD_NAME = "openapi-typescript";
const DEPENDENCIES = { [OLD_NAME]: "^7" };

/** The project after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  return (await migratedMakefile(files, {})).files;
}

const manifest = (scripts: Record<string, string>, extra: object = {}) =>
  JSON.stringify({ devDependencies: DEPENDENCIES, ...extra, scripts }, null, 2);

describe("migrateProject and the group of a script and its callers", () => {
  it.each([
    ["npm with --prefix", "npm --prefix . run gen -- -it"],
    ["turbo", "turbo run gen -- -it"],
    ["pnpm with --filter", "pnpm --filter x run gen -it"],
  ])("migrateProject keeps a script that %s calls with an old flag", async (_, caller) => {
    const files = await migrated({
      // pnpm runs a filtered script only in the package of that name.
      "package.json": manifest({ gen: `${OLD_NAME} a.yaml`, ci: caller }, { name: "x" }),
    });

    expect(files["package.json"]).toContain(`"gen": "${OLD_NAME} a.yaml"`);
  });

  it("migrateProject keeps every script a glob call passes an old flag to", async () => {
    const scripts = { "t:a": `${OLD_NAME} a.json`, "t:b": `${OLD_NAME} b.json` };

    const files = await migrated({
      "package.json": manifest({ ...scripts, t: 'run-p "t:* -- -it"' }),
    });

    expect(files["package.json"]).toContain(`"t:a": "${OLD_NAME} a.json"`);
    expect(files["package.json"]).toContain(`"t:b": "${OLD_NAME} b.json"`);
  });

  it.each([
    ["npm -w", "npm run types -w web -- -it", { workspaces: ["web"] }],
    ["pnpm -r", "pnpm -r run types -- -it", {}],
  ])("migrateProject keeps a workspace script that %s calls with an old flag", async (...row) => {
    const [, caller, extra] = row;
    const files = await migrated({
      "package.json": manifest({ types: caller }, extra),
      "pnpm-workspace.yaml": "packages:\n  - web\n",
      "web/package.json": JSON.stringify({ name: "web", scripts: { types: `${OLD_NAME} s.json` } }),
    });

    expect(files["web/package.json"]).toContain(`${OLD_NAME} s.json`);
  });
});

describe("migrateProject and the group of a default value and its readers", () => {
  it.each([[`: "\${G:=${OLD_NAME}}"`], [`G=\${G:-${OLD_NAME}}`], [`G="\${G-${OLD_NAME}}"`]])(
    "migrateProject keeps the default of %s that a reader runs with -it",
    async (line) => {
      const files = await migrated({
        "package.json": manifest({ gen: "bash ci/run.sh" }),
        "ci/run.sh": `${line}\nnpx $G a.yaml -it\n`,
      });

      expect(files["ci/run.sh"]).toBe(`${line}\nnpx $G a.yaml -it\n`);
    },
  );

  it("migrateProject renames a default whose reader passes no old flag", async () => {
    const line = `: "\${G:=${OLD_NAME}}"`;

    const files = await migrated({
      "package.json": manifest({ gen: "bash ci/run.sh" }),
      "ci/run.sh": `${line}\nnpx $G a.yaml --enum\n`,
    });

    expect(files["ci/run.sh"]).toContain(`: "\${G:=openapi-typesafe}"`);
  });
});
