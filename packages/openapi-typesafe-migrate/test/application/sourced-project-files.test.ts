import { describe, expect, it } from "vitest";
import { lines, migrated } from "../support/makefile-projects.js";

/**
 * A project whose shell scripts source its files (`set -a; . ./.env`): the plan reads each
 * sourced file through the context that reads the files Makefiles include, also one the
 * project's list leaves out (an ignored `.env`), from the script's folder or the project's.
 */

const USE = "npx openapi-typescript a.yaml $FLAGS -it";
const RENAMED = "npx openapi-typesafe a.yaml $FLAGS --immutable";
const SAFE_ENV = "FLAGS=--alphabetize\n";
const OLD_ENV = "FLAGS=-it\n";

describe("migrateProject and a script that sources a project file", () => {
  it("migrateProject reads an ignored .env and renames the flags after it", async () => {
    const script = lines("set -a", ". ./.env", "set +a", USE);

    const result = await migrated({ "gen.sh": script }, {}, { ".env": SAFE_ENV });

    expect(result.files.get("gen.sh")).toBe(lines("set -a", ". ./.env", "set +a", RENAMED));
    expect(result.stepsOf("gen.sh")).toEqual([]);
  });

  it("migrateProject reads a path from the script's own folder", async () => {
    const script = lines(". ./env.sh", USE);

    const result = await migrated({ "scripts/gen.sh": script, "scripts/env.sh": SAFE_ENV });

    expect(result.files.get("scripts/gen.sh")).toBe(lines(". ./env.sh", RENAMED));
  });

  it("migrateProject keeps a step where both folders hold the file", async () => {
    const script = lines(". ./env.sh", USE);
    const project = { "scripts/gen.sh": script, "scripts/env.sh": SAFE_ENV, "env.sh": OLD_ENV };

    const result = await migrated(project);

    expect(result.files.get("scripts/gen.sh")).toBe(script);
    expect(result.stepsOf("scripts/gen.sh")).toEqual(["old-name-in-command"]);
  });

  it("migrateProject keeps a step for a sourced file it cannot read", async () => {
    const script = lines(". ./.env", USE);

    const result = await migrated({ "gen.sh": script }, { special: [".env"] });

    expect(result.files.get("gen.sh")).toBe(script);
    expect(result.stepsOf("gen.sh")).toEqual(["old-name-in-command"]);
  });

  it("migrateProject migrates a sourced file that no kind reads by its name", async () => {
    const script = lines(". ./tools/generate", USE);
    const sourced = lines("npx openapi-typescript b.yaml -it", SAFE_ENV.trim());

    const result = await migrated({ "gen.sh": script, "tools/generate": sourced });

    expect(result.files.get("tools/generate")).toBe(
      lines("npx openapi-typesafe b.yaml --immutable", SAFE_ENV.trim()),
    );
    expect(result.files.get("gen.sh")).toBe(lines(". ./tools/generate", RENAMED));
  });
});
