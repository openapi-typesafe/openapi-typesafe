import { describe, expect, it } from "vitest";
import type { Change } from "../../src/domain/migration-findings.js";
import { migrated } from "../support/makefile-projects.js";

/**
 * The report equals the patches: each rename it names is made in the file and on the line it
 * names. A flag that a Makefile's command reads from a file it includes is patched in that file
 * when the project lists it, and is a step on the Makefile when not (git ignores it). An earlier
 * version named `Makefile:1: -it → --immutable` for `GEN = $(TOOL) a.yaml -it` in an ignored
 * `local.mk`, and `--write` changed nothing there.
 */

interface Project {
  readonly listed: Readonly<Record<string, string>>;
  readonly unlisted: Readonly<Record<string, string>>;
}

const TOOL = "TOOL = npx openapi-typescript\n";
const REFERENCE = (name: string): string => ["$", "(", name, ")"].join("");

const PROJECTS: readonly (readonly [string, Project])[] = [
  [
    "a value of a listed include",
    {
      listed: {
        Makefile: `${TOOL}-include local.mk\ngen:\n\t${REFERENCE("GEN")}\n`,
        "local.mk": `GEN = ${REFERENCE("TOOL")} a.yaml -it\n`,
      },
      unlisted: {},
    },
  ],
  [
    "a value of an ignored include",
    {
      listed: { Makefile: `${TOOL}-include local.mk\ngen:\n\t${REFERENCE("GEN")}\n` },
      unlisted: { "local.mk": `GEN = ${REFERENCE("TOOL")} a.yaml -it\n` },
    },
  ],
  [
    "a recipe of an ignored include",
    {
      listed: { Makefile: `${TOOL}-include local.mk\n` },
      unlisted: { "local.mk": `gen:\n\t${REFERENCE("TOOL")} a.yaml -it\n` },
    },
  ],
  [
    "a recipe of a listed include",
    {
      listed: {
        Makefile: `${TOOL}-include local.mk\n`,
        "local.mk": `gen:\n\t${REFERENCE("TOOL")} a.yaml -it\n`,
      },
      unlisted: {},
    },
  ],
  [
    "a value set in the Makefile and run in an include",
    {
      listed: {
        Makefile: `GEN = npx openapi-typescript a.yaml -it\ninclude rules.mk\n`,
        "rules.mk": `gen:\n\t${REFERENCE("GEN")} -it\n`,
      },
      unlisted: {},
    },
  ],
];

const OLD_GENERATOR = "openapi-typescript";
const NEW_GENERATOR = "openapi-typesafe";

/** The rename a change names (a renamed program is the generator), or undefined for others. */
function renameOf(change: Change): { location: string; from: string; to: string } | undefined {
  if (change.kind === "flag-renamed") {
    return { location: change.location, from: change.from, to: change.to };
  }
  return change.kind === "command-renamed"
    ? { location: change.location, from: OLD_GENERATOR, to: NEW_GENERATOR }
    : undefined;
}

describe("migrateProject reports a rename only where it patches", () => {
  it.each(PROJECTS)("migrateProject patches each reported rename of %s", async (_, project) => {
    const result = await migrated(project.listed, {}, project.unlisted);
    const renames = result.reports.flatMap((report) =>
      report.changes.flatMap((change) => {
        const rename = renameOf(change);
        return rename === undefined ? [] : [{ ...rename, report: report.path }];
      }),
    );

    expect(renames.length).toBeGreaterThan(0);
    for (const rename of renames) {
      const [path, line] = rename.location.split(":");
      const before = (project.listed[path ?? ""] ?? "").split("\n")[Number(line) - 1] ?? "";
      const after = (result.files.get(path ?? "") ?? "").split("\n")[Number(line) - 1] ?? "";

      expect(path).toBe(rename.report);
      expect(before).toContain(rename.from);
      expect(after).toContain(rename.to);
      expect(after).not.toBe(before);
    }
  });

  it("migrateProject patches the flag of a listed include where the include writes it", async () => {
    const [, project] = PROJECTS[0] as readonly [string, Project];

    const result = await migrated(project.listed, {}, project.unlisted);

    expect(result.files.get("local.mk")).toBe(`GEN = ${REFERENCE("TOOL")} a.yaml --immutable\n`);
    expect(result.reports.find(({ path }) => path === "local.mk")?.changes).toEqual([
      { kind: "flag-renamed", location: "local.mk:1", from: "-it", to: "--immutable" },
    ]);
  });

  it("migrateProject names the flag of an ignored include as a step on the Makefile", async () => {
    const [, project] = PROJECTS[2] as readonly [string, Project];

    const result = await migrated(project.listed, {}, project.unlisted);

    expect(result.steps("Makefile")).toEqual([
      {
        kind: "unlisted-file-text",
        location: "local.mk:2",
        renames: [{ from: "-it", to: "--immutable" }],
      },
    ]);
  });

  it("migrateProject names each rename of a line of an ignored include once", async () => {
    const recipe = `\t${REFERENCE("TOOL")} a.yaml -it && ${REFERENCE("TOOL")} b.yaml -it\n`;
    const listed = { Makefile: `${TOOL}-include local.mk\n` };

    const result = await migrated(listed, {}, { "local.mk": `gen:\n${recipe}` });

    expect(result.steps("Makefile")).toEqual([
      {
        kind: "unlisted-file-text",
        location: "local.mk:2",
        renames: [{ from: "-it", to: "--immutable" }],
      },
    ]);
  });
});
