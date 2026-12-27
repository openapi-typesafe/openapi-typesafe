import { describe, expect, it } from "vitest";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` or `${name}` of a make reference. */
const reference = (open: string, name: string, close: string): string =>
  ["$", open, name, close].join("");

describe("migrateMakefile", () => {
  it("migrateMakefile keeps the flags after a variable that a later line sets to another tool", () => {
    const g = reference("(", "G", ")");
    const text = lines("G := openapi-typescript", "gen:", `\t${g} build -it`, "G := mytool");

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(text.replace("G := openapi-typescript", "G := openapi-typesafe"));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateMakefile reports the flags after a variable that a branch sets to another tool", () => {
    const g = reference("(", "G", ")");
    const text = lines(
      "G := openapi-typescript",
      "ifeq ($(CI),1)",
      "G := mytool",
      "else ifdef LOCAL",
      "G := other",
      "endif",
      "gen:",
      `\t${g} build -it`,
    );

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Makefile:1",
        word: "openapi-typescript",
        calledWith: { location: "Makefile:8", flags: ["-it"] },
      },
      {
        kind: "variable-not-only-generator",
        location: "Makefile:8",
        variable: g,
        flags: ["-it"],
        keptAt: "Makefile:1",
      },
    ]);
  });

  it("migrateMakefile keeps the program of a variable that += adds flags to", () => {
    const g = reference("(", "G", ")");
    const text = lines("G := openapi-typescript", "G += --redoc r.yaml", "gen:", `\t${g} -it`);

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(
      lines("G := openapi-typesafe", "G += --redocly r.yaml", "gen:", `\t${g} --immutable`),
    );
  });

  it("migrateMakefile migrates a variable that holds the generator, and keeps a held one", () => {
    const oat = reference("(", "OAT", ")");
    const gen = reference("{", "GEN", "}");
    const docker = reference("(", "DOCKER", ")");
    const text = lines(
      "OAT := openapi-typescript",
      "export GEN ?= npx openapi-typescript \\",
      "  --redoc r.yaml",
      "DOCKER = docker",
      "gen:",
      `\t${oat} a.yaml -it`,
      `\t@${gen} b.yaml -it`,
      `\t${docker} run -it x`,
      "\t$(shell echo openapi-typescript) -it",
      "\techo $$(openapi-typescript c.yaml -it)",
    );

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(
      lines(
        "OAT := openapi-typesafe",
        // ${GEN} keeps -it, which the renamed value would get: the value keeps its old words.
        "export GEN ?= npx openapi-typescript \\",
        "  --redoc r.yaml",
        "DOCKER = docker",
        "gen:",
        `\t${oat} a.yaml --immutable`,
        `\t@${gen} b.yaml -it`,
        `\t${docker} run -it x`,
        "\t$(shell echo openapi-typescript) -it",
        "\techo $$(openapi-typesafe c.yaml --immutable)",
      ),
    );
    const locations = migrated.changes.map((change) =>
      "location" in change ? change.location : "",
    );
    expect(locations).toEqual([1, 6, 10, 10].map((line) => `Makefile:${line}`));
  });

  it("migrateMakefile follows variables set to the generator variable and target variables", () => {
    const [oat, gen, tv] = ["OAT", "GEN", "TV"].map((name) => reference("(", name, ")"));
    const text = lines(
      "OAT := openapi-typescript",
      `GEN := ${oat}`,
      "gen: TV := openapi-typescript",
      "gen:",
      `\t${gen} a.yaml -it`,
      `\t${tv} b.yaml -it`,
    );

    expect(migrateMakefile(text, "Makefile").text).toBe(
      lines(
        "OAT := openapi-typesafe",
        `GEN := ${oat}`,
        "gen: TV := openapi-typesafe",
        "gen:",
        `\t${gen} a.yaml --immutable`,
        `\t${tv} b.yaml --immutable`,
      ),
    );
  });

  // Atomic renames: the variable's flags block the rename, so the name is kept too.
  it("migrateMakefile keeps the name before a variable of old flags", () => {
    const [flags, spec] = ["FLAGS", "SPEC"].map((name) => reference("(", name, ")"));
    const text = lines(
      "FLAGS := -it --redoc r.yaml",
      "SPEC := api.yaml",
      "gen:",
      `\topenapi-typescript ${spec} ${flags}`,
      `\tdocker run ${flags}`,
    );

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Makefile:4",
        word: "openapi-typescript",
        keptFlags: ["-it", "--redoc"],
        blockedBy: flags,
      },
    ]);
  });

  // GNU make 4.4.1 stops on the file: "unterminated variable reference" (ADR-048 step 4).
  it("migrateMakefile reports a recipe with an unclosed expansion, which make stops on", () => {
    const text = "gen:\n\topenapi-typescript a.yaml -it $(X -it\n";

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps.length).toBeGreaterThan(0);
  });
});

describe("migrateMakefile and one-letter variables", () => {
  it("migrateMakefile follows a one-letter variable written without parentheses", () => {
    const text = lines("G := openapi-typescript", "gen:", "\t$G g.yaml -it", "\t$Gx g.yaml -it");

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(
      lines("G := openapi-typesafe", "gen:", "\t$G g.yaml --immutable", "\t$Gx g.yaml -it"),
    );
  });
});

describe("migrateMakefile and computed programs", () => {
  it("migrateMakefile reports the flags after a make function as written", () => {
    const program = "$(or $(GEN),npx openapi-typescript)";
    const text = lines("gen:", `\t@${program} b.yaml -it`, "\tmytool b.yaml -it");

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.manualSteps).toEqual([
      {
        kind: "variable-not-only-generator",
        location: "Makefile:2",
        variable: program,
        flags: ["-it"],
      },
    ]);
  });
});

// Crafted files nest thousands deep; each read stays on a small stack, with no depth bound.
describe("migrateMakefile and deep input", () => {
  // The recursive readers overflowed the stack at 2000 levels; the work is linear.
  const DEPTH = 2000;

  // Review of the simplification, round 15: calls past a depth bound were not read but reported.
  it.each([
    ["one inside the other", "(if a,", ")"],
    // The word is a plain path: any other free word after the spec refuses (the argv rule).
    ["each before a word", "(if a,", " x.ts)"],
    ["as strips", "(strip ", ")"],
  ])("migrateMakefile renames a generator in calls nested %s at any depth", (_, call, close) => {
    const open = ["$", call].join("");
    const nest = (name: string) => `${open.repeat(DEPTH)}npx ${name} a.yaml${close.repeat(DEPTH)}`;

    const migrated = migrateMakefile(lines(`X := ${nest("openapi-typescript")}`), "Makefile");

    expect(migrated.text).toBe(lines(`X := ${nest("openapi-typesafe")}`));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateMakefile names the flags of a program in calls nested at any depth", () => {
    const open = ["$", "(if x,"].join("");
    const nest = (name: string) => `${open.repeat(DEPTH)}npx ${name}${")".repeat(DEPTH)}`;
    const text = lines("gen:", `\t${nest("openapi-typescript")} a.yaml -it`);

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(lines("gen:", `\t${nest("openapi-typesafe")} a.yaml -it`));
    expect(migrated.manualSteps.map((step) => step.kind)).toEqual(["variable-not-only-generator"]);
  });
  // About 0.3 s alone, but 7.5 s under coverage on a loaded machine: over the default 5 s. Its
  // work is checked to grow linearly in work-growth.test.ts.
  const CHAIN_TIMEOUT_MS = 30_000;

  it("migrateMakefile renames the generator at the end of a long chain of variables", {
    timeout: CHAIN_TIMEOUT_MS,
  }, () => {
    const assignments = Array.from(
      { length: DEPTH },
      (_, index) => `V${index} = ${reference("(", `V${index + 1}`, ")")}`,
    );
    const text = lines(
      ...assignments,
      `V${DEPTH} = npx openapi-typescript`,
      "gen:",
      `\t${reference("(", "V0", ")")} a.yaml -it`,
    );

    const migrated = migrateMakefile(text, "Makefile");

    // No depth bound: the program word is followed to its last value, as make expands it.
    expect(migrated.manualSteps).toEqual([]);
    expect(migrated.text).toBe(
      text
        .replace("npx openapi-typescript", "npx openapi-typesafe")
        .replace("a.yaml -it", "a.yaml --immutable"),
    );
  });
});
