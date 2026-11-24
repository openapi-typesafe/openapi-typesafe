import { describe, expect, it } from "vitest";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { withIncludedFiles } from "../../src/domain/make-includes.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { commandLineReplacements } from "../../src/domain/makefile-reading.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";

/**
 * Reading the project's Makefiles joins each Makefile with the files it includes; the migration
 * and the `override` names use that joined source instead of joining the Makefile again. This
 * is the same function of the same files, so the output must not change: seeded projects that
 * mix includes, wildcards, variables, ignored files and overrides are migrated with the planned
 * sources and with sources joined anew, and both must give the same result.
 */
const SEED = 7;
const PROJECT_COUNT = 60;
const MAX_LINES = 6;

const GENERATOR = "npx openapi-typescript";
const OTHER = "docker compose run app";
const RECIPE = "gen:\n\t$(GEN) a.yaml -it\n\t$(MAKE) -C api GEN+=-it\n";

/** Lines a Makefile or an included file may hold. */
const LINES: readonly string[] = [
  `GEN := ${GENERATOR}`,
  `GEN := ${OTHER}`,
  "include mk/a.mk",
  "-include mk/*.mk",
  "-include .env",
  "-include local/*.mk",
  "DIR := mk",
  "-include $(DIR)/b.mk",
  "override GEN := $(GEN) -it",
  "-include $(wildcard .env mk/b.mk)",
];

/** A seeded generator (mulberry32), so every run builds the same projects. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function seededText(random: () => number, tail = ""): string {
  const count = 1 + Math.floor(random() * MAX_LINES);
  const picked = Array.from({ length: count }, () => LINES[Math.floor(random() * LINES.length)]);
  return `${picked.join("\n")}\n${tail}`;
}

/** A seeded project: listed Makefiles, and ignored files on disk. */
function seededProject(random: () => number) {
  const listed = {
    Makefile: seededText(random, RECIPE),
    "api/Makefile": seededText(random, RECIPE),
    "mk/a.mk": seededText(random),
    "mk/b.mk": seededText(random),
  };
  const unlisted = { ".env": "X := 1\n", "local/c.mk": seededText(random).replaceAll("npx ", "") };
  return { listed, unlisted };
}

describe("planCalledMakefiles and the joined source of each Makefile", () => {
  const random = seededRandom(SEED);
  const projects = Array.from({ length: PROJECT_COUNT }, () => seededProject(random));

  it.each(projects.map((project, index) => [index, project] as const))(
    "planned sources migrate project %i as sources joined anew do",
    async (_, { listed, unlisted }) => {
      const files = new InMemoryProjectFiles(listed, [], {}, unlisted);
      const called = await planCalledMakefiles(Object.keys(listed), files);
      const anew = { ...called, joinedSource: () => undefined };
      const migrate = (makefiles: typeof called) => {
        const migrator = makefileMigrator(makefiles);
        return Object.entries(listed).map(([path, text]) => migrator.migrate(text, path));
      };
      const replaced = (path: string, text: string) =>
        commandLineReplacements(withIncludedFiles(text, path, called));

      const planned = migrate(called);
      const joinedAnew = migrate(anew);

      expect(planned).toEqual(joinedAnew);
      for (const [path, text] of Object.entries(listed)) {
        expect(called.replacedNames(path)).toEqual(replaced(path, text));
      }
    },
  );
});
