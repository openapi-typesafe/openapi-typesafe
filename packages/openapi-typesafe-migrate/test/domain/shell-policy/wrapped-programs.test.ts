import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { wrappedWindowsGenerators } from "../../../src/domain/shell-policy/wrapped-programs.js";
import { shellCommands } from "../../../src/domain/shell-words.js";

const stepWords = (line: string): string[] =>
  scriptFindings(`${line}\n`, () => "gen.sh").manualSteps.flatMap((step) =>
    "word" in step ? [step.word] : [],
  );
const wrappedOf = (line: string): string[] =>
  [...wrappedWindowsGenerators(shellCommands(line)[0] ?? [])].map((word) => word.value);

describe("wrappedWindowsGenerators", () => {
  it.each([
    ["chronic npx openapi-typescript.exe a.yaml", ["openapi-typescript.exe"]],
    ["chronic openapi-typescript.cmd a.yaml", ["openapi-typescript.cmd"]],
    ["chronic -v pnpm exec openapi-typescript.ps1 a.yaml", ["openapi-typescript.ps1"]],
    ["npx chronic npx openapi-typescript.cmd a.yaml", ["openapi-typescript.cmd"]],
    ["chronic npm openapi-typescript.cmd", []],
    ["echo npx openapi-typescript.cmd", []],
    ["printf openapi-typescript.cmd", []],
    ["chronic npx openapi-typescript a.yaml", []],
    ["chronic npx openapi-fetch.cmd", []],
    ["chronic a openapi-typescript.cmd", []],
    ["chronic npx", []],
  ])("wrappedWindowsGenerators finds in %s the words %j", (line, words) => {
    expect(wrappedOf(line)).toEqual(words);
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
