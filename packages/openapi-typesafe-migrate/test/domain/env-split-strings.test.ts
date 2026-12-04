import { describe, expect, it } from "vitest";
import { envSplitWords, withEnvSplitStrings } from "../../src/domain/env-split-strings.js";
import { commandLineWords, isCommandLineShell } from "../../src/domain/program-shells.js";

/** `${SHELL}`, built so that no string looks like a template by mistake. */
const VARIABLE = ["$", "{SHELL}"].join("");

describe("envSplitWords", () => {
  it.each([
    ["blanks", " bash \t-e ", ["bash", "-e"]],
    [
      "single quotes",
      "echo 'a b' 'c\\'d' 'e\\\\f' 'g\\nh'",
      ["echo", "a b", "c'd", "e\\f", "g\\nh"],
    ],
    ["double quotes with escapes", 'echo "a b\\tc" "\\"q\\""', ["echo", "a b\tc", '"q"']],
    ["`\\_` as a separator outside quotes", "a\\_b", ["a", "b"]],
    ["`\\_` as a blank inside quotes", '"a\\_b"', ["a b"]],
    ["`\\c`, which ends the string", "a \\c b", ["a"]],
    ["a comment at the start of a word", "a #b c", ["a"]],
    ["a `#` inside a word", "a#b", ["a#b"]],
    ["an empty quoted word", "a '' b", ["a", "", "b"]],
    ["a variable, kept as written", `${VARIABLE} -e`, [VARIABLE, "-e"]],
  ])("envSplitWords splits %s", (_, text, words) => {
    expect(envSplitWords(text)).toEqual(words);
  });
});

describe("withEnvSplitStrings", () => {
  it.each([
    ["-S and its value", ["env", "-S", "bash -e", "-c"], ["env", "bash", "-e", "-c"]],
    ["-S joined to its value", ["/usr/bin/env", "-Sbash -e"], ["/usr/bin/env", "bash", "-e"]],
    ["--split-string=", ["env", "--split-string=bash -e"], ["env", "bash", "-e"]],
    [
      "-S after another option",
      ["env", "-i", "-u", "X", "-S", "sh -e"],
      ["env", "-i", "-u", "X", "sh", "-e"],
    ],
    ["-S of the program, not of env", ["env", "bash", "-S", "a b"], ["env", "bash", "-S", "a b"]],
    ["-S of no env", ["xargs", "-S", "a b"], ["xargs", "-S", "a b"]],
    ["-S with no value", ["env", "-S"], ["env", "-S"]],
    [
      "a -S of the program after a -S string",
      ["env", "-S", "bash", "-S", "a b"],
      ["env", "bash", "-S", "a b"],
    ],
  ])("withEnvSplitStrings reads %s", (_, words, expected) => {
    expect(withEnvSplitStrings(words)).toEqual(expected);
  });

  it.each([
    [["env", "-S", "bash -e", "-c"], true],
    [["env", "-S", "python3 -u", "-c"], false],
  ])("isCommandLineShell sees the program of an env -S string in %j", (words, expected) => {
    expect(isCommandLineShell(words)).toBe(expected);
  });
});

describe("commandLineWords", () => {
  it.each([
    ['/usr/bin/env -S "bash" -e', ["/usr/bin/env", "bash", "-e"]],
    ["env --split-string='sh -e'", ["env", "sh -e"]],
    ["/usr/bin/env -S python3 -u", ["/usr/bin/env", "python3", "-u"]],
    ["bash -e {0}", ["bash", "-e", "{0}"]],
    ["env --split-string bash", ["env", "bash"]],
    ["env -Sbash -e", ["env", "bash", "-e"]],
    ["env --split-strings x", ["env", "--split-strings", "x"]],
    ["", []],
    ["/usr/bin/env -i bash", ["/usr/bin/env", "-i", "bash"]],
  ])("commandLineWords reads %j", (line, words) => {
    expect(commandLineWords(line)).toEqual(words);
  });
});
