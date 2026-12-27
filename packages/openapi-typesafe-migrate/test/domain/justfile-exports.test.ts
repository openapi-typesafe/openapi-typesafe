import { describe, expect, it } from "vitest";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";

/** `${FLAGS}`, built so that no string holds the text of a template placeholder. */
const BRACED_FLAGS = ["$", "{FLAGS}"].join("");

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

const flagsStep = (line: number, variable: string) => ({
  kind: "flags-in-variable",
  location: `justfile:${line}`,
  variable,
  flags: ["-it"],
});

// Atomic renames: the variable's flags block the rename, so the name is kept too.
const keptNameStep = (line: number, blockedBy: string) => ({
  kind: "old-name-in-command",
  location: `justfile:${line}`,
  word: "openapi-typescript",
  keptFlags: ["-it"],
  blockedBy,
});

// A variable that just does not export may still come from the environment of the recipe:
// unknown to the tool, it may hold old flags, so it blocks the rename too.
const unknownStep = (line: number, blockedBy: string) => ({
  kind: "old-name-in-command",
  location: `justfile:${line}`,
  word: "openapi-typescript",
  blockedBy,
  blockerValue: "unknown",
});

describe("migrateJustfile and exported variables", () => {
  it("migrateJustfile reports the old flags of an exported variable used as a shell variable", () => {
    const text = lines(
      `export FLAGS := "-it"`,
      `LOCAL := "-it"`,
      "types:",
      "    npx openapi-typescript a.yaml $FLAGS",
      `    npx openapi-typescript b.yaml ${BRACED_FLAGS}`,
      "    npx openapi-typescript c.yaml $LOCAL",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.manualSteps).toEqual([
      keptNameStep(4, "$FLAGS"),
      keptNameStep(5, BRACED_FLAGS),
      unknownStep(6, "$LOCAL"),
    ]);
  });

  it("migrateJustfile reports the old flags of an exported recipe parameter", () => {
    const text = lines(
      `types $OPTS="-it" other="-it":`,
      "    npx openapi-typescript a.yaml $OPTS",
      "    npx openapi-typescript b.yaml $other",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.manualSteps).toEqual([keptNameStep(2, "$OPTS"), unknownStep(3, "$other")]);
  });

  it("migrateJustfile reads every variable as exported with set export", () => {
    const text = lines(
      "set export := true",
      `FLAGS := "-it"`,
      `GEN := "npx openapi-typescript"`,
      "types:",
      "    $GEN a.yaml $FLAGS -it",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toContain("$GEN a.yaml $FLAGS --immutable");
    expect(migrated.manualSteps).toEqual([flagsStep(5, "$FLAGS")]);
  });

  it("migrateJustfile reads set export with a comment after it", () => {
    const text = lines("set export # all", `FLAGS := "-it"`, "t:", "    openapi-typescript $FLAGS");

    expect(migrateJustfile(text, "justfile").manualSteps).toEqual([keptNameStep(4, "$FLAGS")]);
  });
});
