import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { MAX_PASTED_TEXT } from "../../src/domain/make-scripts/paste-choices.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

/**
 * How a value with shared pipelines is pasted (value-nodes.ts): a use that reads its stub as a
 * command of its own pastes the stub, and a use that does not (a subshell, quotes) pastes the
 * whole value, with its escapes and its own references, known or not. A value pasted in quotes
 * inside another value is pasted whole into it. A line whose conditional branches would copy
 * more text than one use may read keeps those references as holes, with a step.
 */

const use = (name: string): string => ["$(", name, ")"].join("");
const migrated = (text: string) => migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);
const renamesAt = (text: string): string[] =>
  migrated(text)
    .changes.flatMap((change) =>
      "location" in change ? [`${change.location} ${change.kind}`] : [],
    )
    .sort();

describe("migrateMakefile with a value of shared pipelines", () => {
  it.each([
    [
      "in a subshell",
      `V = cd $$HOME ; echo ${use("U")} ; npx openapi-typescript\ngen:\n\t( ${use("V")} a.yaml -it )\n`,
    ],
    [
      "as its own command",
      `V = cd $$HOME ; echo ${use("U")} ; npx openapi-typescript\ngen:\n\t${use("V")} a.yaml -it\n`,
    ],
    [
      "with a known value of its own",
      `W = .\nV = cd ${use("W")} ; echo a ; npx openapi-typescript\ngen:\n\t( ${use("V")} a.yaml -it )\n`,
    ],
  ])("migrateMakefile renames the generator of a value used %s", (_, text) => {
    expect(renamesAt(text)).toEqual([
      expect.stringMatching(/^Makefile:\d command-renamed$/),
      expect.stringMatching(/^Makefile:\d flag-renamed$/),
    ]);
    expect(migrated(text).manualSteps).toEqual([]);
  });

  it("migrateMakefile renames a generator after a value pasted in quotes in another", () => {
    const text = `V = cd . ; echo a ; cd .\nX = sh -c "${use("V")} ; npx openapi-typescript a.yaml -it"\ngen:\n\t${use("X")}\n`;

    expect(renamesAt(text)).toEqual(["Makefile:2 command-renamed", "Makefile:2 flag-renamed"]);
  });
});

describe("migrateMakefile with branches that copy a long line", () => {
  const branches = "ifdef A\nG = cd . ; npx openapi-typescript\nelse\nG = cd . ; npx x\nendif\n";
  const long = "x".repeat(MAX_PASTED_TEXT / 2);

  it("migrateMakefile keeps the branched reference of a long line as a step", () => {
    const result = migrated(`${branches}gen:\n\techo ${long} ; ${use("G")} a.yaml -it\n`);

    expect(result.manualSteps).toContainEqual(
      expect.objectContaining({ cause: "deep-paste", location: "Makefile:7" }),
    );
  });

  it("migrateMakefile names a reference over the size bound once on a line read in each branch", () => {
    // A chain of any depth is pasted; one whose text is over the bound is not.
    const chain = Array.from(
      { length: 17 },
      (_, index) => `A${index} = cd . ; ${use(`A${index + 1}`)}\n`,
    );
    const last = `A17 = echo ${"x".repeat(MAX_PASTED_TEXT)} ; npx openapi-typescript\n`;
    const text = `${branches}${chain.join("")}${last}gen:\n\t${use("G")} ; ${use("A0")} -it\n`;

    const steps = migrated(text).manualSteps.filter(
      // The reference whose text is over the bound: `A16 = cd . ; $(A17)`.
      (step) => "location" in step && step.location === "Makefile:22",
    );
    expect(steps).toEqual([expect.objectContaining({ cause: "deep-paste" })]);
  });
});
