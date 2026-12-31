import { describe, expect, it } from "vitest";
import { parseCliArguments } from "../../src/cli/cli-arguments.js";

/** Why there is more than one schema argument: an unknown flag before a word, or a glob. */

describe("parseCliArguments: a word after an unknown flag", () => {
  const messageOf = (argv: readonly string[]): string => {
    try {
      parseCliArguments(argv);
    } catch (error) {
      expect(error).toMatchObject({ code: "CLI_INPUT_EXTRA" });
      return (error as Error).message;
    }
    return "";
  };

  it("parseCliArguments names the unknown flag before the extra argument", () => {
    expect(messageOf(["--prettier-config", "x", "a.yaml"])).toBe(
      "Only one schema argument is allowed, but 2 were given: x a.yaml. --prettier-config is an " +
        "unknown flag, which takes no value, so x counts as a schema argument. Leave out " +
        "--prettier-config and its value, or correct the name of the flag (see --help).",
    );
  });

  it("parseCliArguments names each unknown flag, also a short one", () => {
    const message = messageOf(["a.yaml", "--out", "b.ts", "-tx", "y"]);

    expect(message).toContain("--out is an unknown flag");
    expect(message).toContain("-x is an unknown flag");
  });

  it.each([
    [["--bogus=x", "a.yaml", "b.yaml"]],
    [["--enum", "a.yaml", "b.yaml"]],
    [["a.yaml", "b.yaml", "--bogus"]],
    [["a.yaml", "--bogus", "--", "b.yaml"]],
  ])("parseCliArguments with %j names the shell's glob, not a flag", (argv) => {
    const message = messageOf(argv);

    expect(message).toContain("A shell expands an unquoted *");
    expect(message).not.toContain("unknown flag");
  });

  it("parseCliArguments hides the secrets of the word", () => {
    expect(messageOf(["--bogus", "https://user:SECRET@host/x?key=SECRET", "a.yaml"])).not.toContain("SECRET");
  });
});
