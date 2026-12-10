import { describe, expect, it } from "vitest";
import { shellFileUse } from "../../src/domain/shell-file-uses.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { textArgumentSpans } from "../../src/domain/shell-invocations/text-arguments.js";
import { shellOptionWidth } from "../../src/domain/shell-scripts.js";

describe("shellFileUse", () => {
  it.each([
    [["bash", "ci/cmds.txt"], { kind: "none" }],
    [["bash", "-eo", "pipefail", "x.txt"], { kind: "none" }],
    [["bash"], { kind: "runs-input" }],
    [["sh", "-c", "x"], { kind: "runs-input" }],
    [["bash", "-ec", "x"], { kind: "runs-input" }],
    [["sh", "-s", "a"], { kind: "runs-input" }],
    [["sudo", "bash", "-c", "x"], { kind: "runs-input" }],
    [["bash", "-o", "pipefail"], { kind: "runs-input" }],
    [["sed", "-n", "2p", "a"], { kind: "reads-part", words: ["2p", "a"] }],
    [["sudo", "head", "-5", "a"], { kind: "reads-part", words: ["a"] }],
    [["cat", "a"], { kind: "none" }],
    [["npx", "x"], { kind: "none" }],
    [["A=1"], { kind: "none" }],
  ])("shellFileUse reads %j", (values, use) => {
    expect(shellFileUse(values)).toEqual(use);
  });
});

describe("shellOptionWidth", () => {
  it.each([
    ["-e", 1],
    ["-o", 2],
    ["+o", 2],
    ["-eo", 2],
    ["-O", 2],
    ["-oo", 3],
    ["--norc", 1],
    ["x.txt", 1],
  ])("shellOptionWidth of %j is %i", (word, width) => {
    expect(shellOptionWidth(word)).toBe(width);
  });
});

describe("the shell reader's run files (round 23)", () => {
  it.each([
    ["bash ci/cmds.txt"],
    ["bash < ci/cmds.txt"],
    ["< ci/cmds.txt sh"],
    ["sudo bash ci/cmds.txt"],
    ["env X=1 bash ci/cmds.txt"],
    ["timeout 60 bash ci/cmds.txt"],
    ["nohup sh ci/cmds.txt"],
    ["exec bash ci/cmds.txt"],
    ["nice -n 5 bash ci/cmds.txt"],
    ["bash -eo pipefail ci/cmds.txt"],
    ["bash -o pipefail ci/cmds.txt"],
    ['eval "$(cat ci/cmds.txt)"'],
    ['C="$(cat ci/cmds.txt)" && eval "$C"'],
    ["xargs -a ci/cmds.txt -I{} sh -c {}"],
    ["xargs --arg-file=ci/cmds.txt -I{} sh -c {}"],
    ['while read -r l; do eval "$l"; done < ci/cmds.txt'],
    ["cat ci/a.txt ci/cmds.txt | sh"],
    [". ./ci/cmds.txt"],
  ])("findInvocations runs the file of %j", (text) => {
    expect(findInvocations(text).runFiles).toContain("file:ci/cmds.txt");
  });

  it.each([
    ['while read -r l; do echo "$l"; done < ci/cmds.txt'],
    ["xargs -a ci/cmds.txt sh -c 'echo \"$@\"' _"],
    ["cat ci/cmds.txt"],
  ])("findInvocations runs no file for %j", (text) => {
    expect(findInvocations(text).runFiles).not.toContain("file:ci/cmds.txt");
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
