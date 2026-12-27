import { describe, expect, it } from "vitest";
import { inputAssignments } from "../../src/domain/input-assignments.js";
import type { ShellCommand } from "../../src/domain/shell-word-parts.js";

/** A command of plain words, split on blanks. */
const commandOf = (text: string): ShellCommand =>
  text.split(" ").map((value, index) => ({ start: index, end: index + 1, value, raw: value }));

describe("inputAssignments", () => {
  it.each([
    ["read -r G", ["G"]],
    ["read -r A B", ["A", "B"]],
    ["read", ["REPLY"]],
    ["read -p prompt -t 5 G", ["G"]],
    ["read -pprompt G", ["G"]],
    ["read -a ARR", ["ARR"]],
    ["read -raARR", ["ARR"]],
    ["read -- G", ["G"]],
    ["builtin read G", ["G"]],
    ["command read G", ["G"]],
    ["getopts ab: OPT", ["OPT"]],
    ["getopts", []],
    ["mapfile -t LINES", ["LINES"]],
    ["mapfile -n 3", ["MAPFILE"]],
    ["readarray -d , LINES", ["LINES"]],
    ["read 1bad", []],
    ["echo G", []],
  ])("inputAssignments of %s", (text, names) => {
    expect(inputAssignments(commandOf(text))).toEqual(names);
  });
});
