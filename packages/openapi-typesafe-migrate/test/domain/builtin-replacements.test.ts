import { describe, expect, it } from "vitest";
import { commandRoles } from "../../src/domain/command-roles.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import {
  builtinReplacements,
  type SourcedFunctionNames,
} from "../../src/domain/shell-policy/builtin-replacements.js";
import { changeKind, changersOf } from "../../src/domain/shell-policy/positional-changers.js";

/** The commands of a text, with the first, which each test has. */
function commandsOf(text: string) {
  const { invocations } = findInvocations(text);
  const [first] = invocations;
  if (first === undefined) {
    throw new Error(`no command in ${text}`);
  }
  return { invocations, first };
}

/** Whether a command of a text runs other code than the program its name names. */
function isReplacedAt(text: string, index: number, sourced?: SourcedFunctionNames): boolean {
  const { invocations, first } = commandsOf(text);
  const command = invocations.at(index) ?? first;
  const program = commandRoles(command.words).program ?? 0;
  return builtinReplacements(invocations, sourced).isReplaced(command, program);
}

/** Whether the last command of a text runs other code than the program its name names. */
const isLastReplaced = (text: string, sourced?: SourcedFunctionNames): boolean =>
  isReplacedAt(text, -1, sourced);

/** The kinds of the changers of a text's positional parameters, in order. */
function changeKinds(text: string): (string | undefined)[] {
  return changersOf(findInvocations(text).invocations).map(changeKind);
}

describe("builtinReplacements", () => {
  it("isReplaced of a builtin with no function, alias or unshown code is false", () => {
    expect(isLastReplaced("shift\n")).toBe(false);
  });

  it("isReplaced of a builtin a function of the text replaces is true, in both forms", () => {
    expect([
      isLastReplaced("shift() { :; }\nshift\n"),
      isLastReplaced("function shift { :; }\nshift\n"),
    ]).toEqual([true, true]);
  });

  it("isReplaced of a builtin an alias takes over is true", () => {
    expect(isLastReplaced("alias shift=:\nshift\n")).toBe(true);
  });

  it("isReplaced of a builtin that enable -n turns off is true, even with command", () => {
    expect(isLastReplaced("enable -n shift\ncommand shift\n")).toBe(true);
  });

  it("isReplaced of a builtin a function replaces under command or builtin is false", () => {
    expect([
      isLastReplaced("shift() { :; }\ncommand shift\n"),
      isLastReplaced("shift() { :; }\nbuiltin shift\n"),
    ]).toEqual([false, false]);
  });

  it("isReplaced of a builtin a sourced file's function replaces is true", () => {
    const sourced = { has: (name: string) => name === "shift", isRead: () => true };

    expect(isLastReplaced(". ./lib.sh\nshift\n", sourced)).toBe(true);
  });

  it("isReplaced after a source the tool does not read, or an open eval, is true", () => {
    expect([isLastReplaced(". ./lib.sh\nshift\n"), isLastReplaced('eval "$x"\nshift\n')]).toEqual([
      true,
      true,
    ]);
  });

  it("isReplaced after an alias of a computed name is true", () => {
    expect(isLastReplaced('alias "$n=:"\nshift\n')).toBe(true);
  });

  it("isReplaced before unshown code is false, in a function body true", () => {
    expect([
      isReplacedAt('shift\neval "$x"\n', 0),
      isReplacedAt('g() { shift; }\neval "$x"\n', 0),
    ]).toEqual([false, true]);
  });

  it("namedFunctions gives the text's functions, none after a source or unshown code", () => {
    const own = commandsOf("$f\nput() { :; }\n");
    const sourcing = commandsOf("$f\n. ./lib.sh\n");
    const unshown = commandsOf('eval "$x"\n$f\n');
    const last = unshown.invocations.at(-1) ?? unshown.first;

    expect([...(builtinReplacements(own.invocations).namedFunctions(own.first) ?? [])]).toEqual([
      "put",
    ]);
    expect(
      builtinReplacements(sourcing.invocations).namedFunctions(sourcing.first),
    ).toBeUndefined();
    expect(builtinReplacements(unshown.invocations).namedFunctions(last)).toBeUndefined();
  });

  it("mayRunOther of a name a function takes over, or after unshown code, is true", () => {
    const replaced = builtinReplacements(findInvocations("put() { :; }\n").invocations);
    const unshown = builtinReplacements(findInvocations('eval "$x"\n').invocations);

    expect([replaced.mayRunOther("put"), replaced.mayRunOther("echo")]).toEqual([true, false]);
    expect(unshown.mayRunOther("echo")).toBe(true);
  });
});

describe("changersOf", () => {
  it("changersOf gives set and shift as themselves", () => {
    expect(changeKinds("set -- a\nshift\n")).toEqual(["set", "shift"]);
  });

  it("changersOf gives a source and an open eval as unknown changes", () => {
    expect(changeKinds('. ./lib.sh\neval "$x"\n')).toEqual(["unknown", "unknown"]);
  });

  it("changersOf skips a shift that a function of the text replaces: it is a call", () => {
    expect(changeKinds("shift() { :; }\nshift\n")).toEqual([]);
  });

  it("changersOf gives a shift an alias or enable -n takes over as an unknown change", () => {
    expect([
      changeKinds("alias shift=:\nshift\n"),
      changeKinds("enable -n shift\nshift\n"),
    ]).toEqual([["unknown"], ["unknown"]]);
  });

  it("changersOf gives a shift after unshown code as an unknown change", () => {
    expect(changeKinds('eval "$x"\nshift\n')).toEqual(["unknown", "unknown"]);
  });

  it("changersOf skips other commands", () => {
    expect(changeKinds("echo shift\n")).toEqual([]);
  });

  it("changeKind of a command changersOf did not find is undefined", () => {
    const { first } = commandsOf("echo\n");

    expect(changeKind(first)).toBeUndefined();
  });
});
