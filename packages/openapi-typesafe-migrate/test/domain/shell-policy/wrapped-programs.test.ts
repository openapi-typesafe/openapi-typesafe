import { describe, expect, it } from "vitest";
import { ownParsedCommands } from "../../../src/domain/shell-policy/parsed-commands.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { wrappedProgramWords } from "../../../src/domain/shell-policy/wrapped-programs.js";

const stepWords = (line: string): string[] =>
  scriptFindings(`${line}\n`, () => "gen.sh").manualSteps.flatMap((step) =>
    "word" in step ? [step.word] : [],
  );
const wrappedOf = (line: string): string[] =>
  [...wrappedProgramWords(ownParsedCommands(line)[0] ?? [])].map((word) => word.value);

describe("wrappedProgramWords", () => {
  it.each([
    ["chronic npx openapi-typescript.exe a.yaml", ["npx", "openapi-typescript.exe"]],
    ["chronic openapi-typescript.cmd a.yaml", ["openapi-typescript.cmd"]],
    ["chronic -v pnpm exec openapi-typescript.ps1 a.yaml", ["-v", "openapi-typescript.ps1"]],
    ["chronic a openapi-typescript.cmd", ["a"]],
    ["echo npx openapi-typescript.cmd", []],
    ["printf openapi-typescript.cmd", []],
    ["npx openapi-typescript a.yaml", ["a.yaml"]],
  ])("wrappedProgramWords finds in %s the words %j", (line, words) => {
    expect(wrappedOf(line)).toEqual(words);
  });
});

/** `${K:-typescript}` and `${P:-openapi-}`: parameter defaults that complete half of the name. */
const TAIL = ["$", "{K:-typescript}"].join("");
const HEAD = ["$", "{P:-openapi-}"].join("");

describe("scriptFindings and a half of the name a wrapped program may run", () => {
  it.each([
    [`chronic npx openapi-${TAIL} a.yaml -it`, `openapi-${TAIL}`],
    [
      `chronic npx ./node_modules/.bin/openapi-${TAIL} a.yaml`,
      `./node_modules/.bin/openapi-${TAIL}`,
    ],
    [`chronic npx ${HEAD}typescript a.yaml -it`, `${HEAD}typescript`],
  ])("scriptFindings gives a step for %s", (line, word) => {
    expect(stepWords(line)).toEqual([word]);
  });

  it("scriptFindings leaves the text a writer writes: echo npx and half of the name", () => {
    expect(stepWords(`echo npx openapi-${TAIL}`)).toEqual([]);
  });
});

describe("scriptFindings and a wrapped Windows generator", () => {
  it.each([
    ["after an unknown wrapper and a launcher", "chronic npx openapi-typescript.exe a.yaml -it"],
    ["right after an unknown wrapper", "chronic openapi-typescript.cmd a.yaml"],
  ])("scriptFindings gives a step for the generator with a suffix %s", (_, line) => {
    expect(stepWords(line)).toEqual([line.split(" ").find((word) => word.includes("."))]);
  });

  it.each([["echo openapi-typescript.cmd"], ["echo npx openapi-typescript.cmd"]])(
    "scriptFindings leaves the text a writer writes: %s",
    (line) => {
      expect(stepWords(line)).toEqual([]);
    },
  );
});
