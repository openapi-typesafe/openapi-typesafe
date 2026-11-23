import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CHECK_PRELUDE, failedCheckNames } from "../../src/adapters/check-diagnostics.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";

const NAMES = ["components", "paths"];
/** The check file layout: two import lines, the prelude, one check line per name. */
const CHECK_FILE = ts.createSourceFile(
  "/check.ts",
  ["import a;", "import b;", ...CHECK_PRELUDE, "check components;", "check paths;"].join("\n"),
  ts.ScriptTarget.ES2022,
);
const NOT_IDENTICAL = 2344;
const INSTANTIATION_TOO_DEEP = 2589;
const CANNOT_FIND_NAME = 2304;

/** A diagnostic on the given 0-based line of the check file. */
function diagnosticOnLine(code: number, line: number): ts.Diagnostic {
  return {
    category: ts.DiagnosticCategory.Error,
    code,
    file: CHECK_FILE,
    start: CHECK_FILE.getPositionOfLineAndCharacter(line, 0),
    length: 1,
    messageText: "message",
  };
}

const checkLine = (index: number): number => 2 + CHECK_PRELUDE.length + index;

describe("failedCheckNames", () => {
  it("failedCheckNames maps TS2344 on a check line to the checked name", () => {
    const diagnostics = [diagnosticOnLine(NOT_IDENTICAL, checkLine(1))];

    expect([...failedCheckNames(diagnostics, CHECK_FILE, NAMES, "/c.ts")]).toEqual(["paths"]);
  });

  it("failedCheckNames with no diagnostics returns no names", () => {
    expect(failedCheckNames([], CHECK_FILE, NAMES, "/c.ts").size).toBe(0);
  });

  it("failedCheckNames turns a checker limit diagnostic into CHECKER_LIMIT", () => {
    const diagnostics = [diagnosticOnLine(INSTANTIATION_TOO_DEEP, checkLine(0))];

    expect(() => failedCheckNames(diagnostics, CHECK_FILE, NAMES, "/c.ts")).toThrow(
      expect.objectContaining({ code: HarnessErrorCode.CheckerLimit }),
    );
  });

  it.each([
    ["another code on a check line", diagnosticOnLine(CANNOT_FIND_NAME, checkLine(0))],
    ["TS2344 outside the check lines", diagnosticOnLine(NOT_IDENTICAL, 0)],
    [
      "a diagnostic without a position",
      { ...diagnosticOnLine(NOT_IDENTICAL, 0), start: undefined },
    ],
  ])("failedCheckNames with %s throws IDENTITY_CHECK_INVALID", (_, diagnostic) => {
    expect(() => failedCheckNames([diagnostic], CHECK_FILE, NAMES, "/c.ts")).toThrow(
      expect.objectContaining({ code: HarnessErrorCode.IdentityCheckInvalid }),
    );
  });
});
