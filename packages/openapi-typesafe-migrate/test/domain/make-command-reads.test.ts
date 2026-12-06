import { describe, expect, it } from "vitest";
import { functionArguments } from "../../src/domain/make-expansions.js";
import {
  appendedReads,
  type CommandContext,
  commandReads,
  shellCallReads,
} from "../../src/domain/make-scripts/command-reads.js";
import { expansionLevels } from "../../src/domain/make-scripts/evaluated-text.js";
import { makeText } from "../../src/domain/make-scripts/make-text.js";
import { valuePaster } from "../../src/domain/make-scripts/paste-choices.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ShellCommand, ShellWord } from "../../src/domain/shell-word-parts.js";
import { sourceSpan } from "../../src/domain/source/source-map.js";

const NO_WORDS: CommandContext = {
  words: {
    programOf: () => undefined,
    referenceOf: () => undefined,
    valueAt: () => undefined,
    valuesAt: () => undefined,
  },
  levels: expansionLevels([]),
};

/** The words of `text` at the offsets where each of `values` is first found from `from`. */
function wordsOf(text: string, values: readonly string[]): ShellCommand {
  let from = 0;
  return values.map((value): ShellWord => {
    const start = text.indexOf(value, from);
    from = start + value.length;
    return { value, raw: value, start, end: from } as ShellWord;
  });
}

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

describe("commandReads", () => {
  it("commandReads copies the words of one piece as the Source writes them", () => {
    const text = "GEN := npx  openapi-typescript $$X\n";
    const command = wordsOf(text, ["npx", "openapi-typescript", "$$X"]);

    const [read] = commandReads(makeText(text), [command], NO_WORDS);

    expect(read?.script.text).toBe("npx  openapi-typescript $X");
  });

  it("commandReads joins two pieces with make's blank and maps each word to its piece", () => {
    const text = lines("GEN = npx", "GEN += openapi-typescript -it");
    const command = wordsOf(text, ["npx", "openapi-typescript", "-it"]);

    const [read] = commandReads(makeText(text), [command], NO_WORDS);
    const script = read?.script;
    const at = script?.text.indexOf("openapi-typescript") ?? -1;
    const span = script && sourceSpan(script.map, { start: at, end: at + 18 });

    expect(script?.text).toBe("npx openapi-typescript -it");
    expect(span).toEqual({ start: text.indexOf("openapi-typescript"), end: text.indexOf(" -it") });
  });

  it("commandReads maps a span across two pieces to no Source", () => {
    const text = lines("GEN = npx", "GEN += openapi-typescript");
    const command = wordsOf(text, ["npx", "openapi-typescript"]);

    const [read] = commandReads(makeText(text), [command], NO_WORDS);
    const script = read?.script;

    expect(script && sourceSpan(script.map, { start: 0, end: 5 })).toBeUndefined();
  });

  it("commandReads reads pieces that go back in the Source, with their holes", () => {
    const text = lines("G := $(N)px", "GEN := $(G) openapi-typescript");
    const later = wordsOf(text, ["openapi-typescript"]);
    const earlier = wordsOf(text, ["$(N)px"]);

    const [read] = commandReads(makeText(text), [[...earlier, ...later]], NO_WORDS);

    expect(read?.script.text).toBe("$(N)px openapi-typescript");
    expect(read?.script.holes.map((hole) => hole.span)).toEqual([{ start: 0, end: 4 }]);
  });

  it("commandReads makes a reference inside a call's argument a hole of its own", () => {
    const text = "X := $(if a,$(firstword openapi-typescript) b)\n";
    const command = wordsOf(text, ["$(firstword openapi-typescript)", "b"]);

    const [read] = commandReads(makeText(text), [command], NO_WORDS);

    expect(read?.script.holes).toHaveLength(1);
  });

  it("commandReads skips a command with no words", () => {
    expect(commandReads(makeText("X :=\n"), [[]], NO_WORDS)).toEqual([]);
  });

  it("commandReads makes a word that goes back in the Source a piece of its own", () => {
    const text = lines("A := npx", "B := openapi-typescript");
    const [earlier] = wordsOf(text, ["npx"]);
    const [later] = wordsOf(text, ["openapi-typescript"]);

    const [read] = commandReads(makeText(text), [[later, earlier] as ShellCommand], NO_WORDS);

    expect(read?.script.text).toBe("openapi-typescript npx");
  });

  it("commandReads parts two words that other text of their line stands between", () => {
    const text = "A := npx | openapi-typescript\n";
    const command = wordsOf(text, ["npx", "openapi-typescript"]);

    const [read] = commandReads(makeText(text), [command], NO_WORDS);

    expect(read?.script.text).toBe("npx openapi-typescript");
  });
});

describe("shellCallReads", () => {
  it("shellCallReads gives the argument of $(shell …) to one shell as a whole script", () => {
    const text = "X := $(shell V=npx; $$V openapi-typescript)\n";

    const [call] = shellCallReads(
      makeText(text),
      functionArguments(text, "shell"),
      valuePaster(makeText(text), NO_WORDS.words),
    );

    expect(call?.read.script.mode).toBe("whole");
    expect(call?.read.script.text).toBe("V=npx; $V openapi-typescript");
    expect([call?.start, call?.end]).toEqual([text.indexOf("$(shell"), text.indexOf("\n")]);
  });
});

describe("appendedReads", () => {
  it("appendedReads reads appended text after the program of the value", () => {
    const text = "GEN += -it\n";
    const program = { written: "$(GEN)", program: "generator" as const };

    const reads = appendedReads(
      makeText(text),
      [{ words: wordsOf(text, ["-it"]), program }],
      NO_WORDS,
    );

    expect(reads.map((read) => [read.script.text, read.appendedTo])).toEqual([["-it", program]]);
  });

  it("appendedReads skips appended text with no words", () => {
    const program = { written: "$(GEN)", program: "generator" as const };

    expect(appendedReads(makeText("GEN +=\n"), [{ words: [], program }], NO_WORDS)).toEqual([]);
  });
});

describe("migrateMakefile and the commands of make functions", () => {
  it.each([
    ["a value", "X := $(shell npx openapi-typescript a.yaml -it)\n"],
    ["a recipe line", "gen:\n\techo $(shell npx openapi-typescript a.yaml -it)\n"],
    ["an argument of $(if …)", "X := $(if a,$(shell npx openapi-typescript a.yaml -it))\n"],
    ["the text of $(foreach …)", "X := $(foreach f,a b,npx openapi-typescript $(f) -it;)\n"],
  ])("migrateMakefile renames the generator a command runs in %s", (_, text) => {
    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(
      text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable"),
    );
  });

  it("migrateMakefile reports a call that computes a new text inside $(shell …)", () => {
    const text = "X := $(shell $(firstword openapi-typescript))\n";

    const steps = migrateMakefile(text, "Makefile").manualSteps;

    expect(steps.map((step) => ("word" in step ? step.word : step.kind))).toEqual([
      "$(firstword openapi-typescript)",
    ]);
  });
});

describe("migrateMakefile and values joined from several lines", () => {
  it("migrateMakefile renames the generator a += part of a value runs, on its own line", () => {
    const text = lines("GEN = npx", "GEN += openapi-typescript a.yaml -it", "gen:", "\t$(GEN)");

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(
      lines("GEN = npx", "GEN += openapi-typesafe a.yaml --immutable", "gen:", "\t$(GEN)"),
    );
  });
});
