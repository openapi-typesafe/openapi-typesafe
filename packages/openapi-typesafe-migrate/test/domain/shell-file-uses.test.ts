import { describe, expect, it } from "vitest";
import { shellFileUse } from "../../src/domain/shell-file-uses.js";
import { textArgumentSpans } from "../../src/domain/shell-invocations/text-arguments.js";

describe("shellFileUse", () => {
  it.each([
    [["bash", "ci/cmds.txt"], { kind: "runs", word: "ci/cmds.txt" }],
    [["/bin/sh", "-e", "x.md"], { kind: "runs", word: "x.md" }],
    [["bash", "-o", "pipefail", "x.txt"], { kind: "runs", word: "x.txt" }],
    [["bash", "--", "x.txt"], { kind: "runs", word: "x.txt" }],
    [["source", "env.txt"], { kind: "runs", word: "env.txt" }],
    [[".", "./env.txt"], { kind: "runs", word: "./env.txt" }],
    [["A=1", "zsh", "f"], { kind: "runs", word: "f" }],
    [["bash"], { kind: "runs-input" }],
    [["sh", "-c", "x"], { kind: "runs-input" }],
    [["bash", "-ec", "x"], { kind: "runs-input" }],
    [["sh", "-s", "a"], { kind: "runs-input" }],
    [["cat", "-n", "a", "b"], { kind: "reads", words: ["a", "b"], isWhole: true }],
    [["sed", "-n", "2p", "a"], { kind: "reads", words: ["2p", "a"], isWhole: false }],
    [["npx", "x"], { kind: "none" }],
    [["source"], { kind: "none" }],
    [["A=1"], { kind: "none" }],
  ])("shellFileUse reads %j", (values, use) => {
    expect(shellFileUse(values)).toEqual(use);
  });
});

describe("textArgumentSpans", () => {
  it("textArgumentSpans gives the arguments of an echo whose output goes nowhere", () => {
    const text = "echo npx openapi-typescript >> notes.txt\n";

    expect(textArgumentSpans(text)).toHaveLength(2);
  });

  it.each([
    ["echo npx openapi-typescript | sh\n"],
    ["echo npx openapi-typescript 2>&1 | sh\n"],
    ["printf '%s' 'npx openapi-typescript' |& bash\n"],
  ])("textArgumentSpans keeps the places of a piped text command: %j", (text) => {
    expect(textArgumentSpans(text)).toEqual([]);
  });

  it("textArgumentSpans reads a pipe only up to the end of the command", () => {
    const text = "echo openapi-typescript\nfoo | sh\n";

    expect(textArgumentSpans(text)).toHaveLength(1);
  });
});
