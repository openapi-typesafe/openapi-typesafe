import ts from "typescript";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";

/**
 * Strict identity (ENGINEERING_PLAN 2.4): unlike mutual assignability it tells `readonly` apart and
 * does not treat `any` as equal to everything.
 */
export const CHECK_PRELUDE = [
  "type __Identical<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)" +
    " ? true : false;",
  "type __Expect<T extends true> = T;",
];
/** The two `import type` lines before the prelude. */
export const CHECK_IMPORT_LINES = 2;

/**
 * TS2344, "Type 'false' does not satisfy the constraint 'true'": the one answer that means "not
 * identical".
 */
const NOT_IDENTICAL_CODE = 2344;
/**
 * Diagnostics of TypeScript giving up on a comparison: instantiation too deep (TS2589), stack too
 * deep (TS2321), comparison too complex (TS2859). They say nothing about the types, so they are a
 * CHECKER_LIMIT, as a `RangeError` is, not a difference.
 */
const CHECKER_LIMIT_CODES: ReadonlySet<number> = new Set([2589, 2321, 2859]);

function describeDiagnostic(diagnostic: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  return `TS${diagnostic.code} ${message}`;
}

/** The checked name a diagnostic of the check file is about; undefined outside the check lines. */
function checkedName(
  diagnostic: ts.Diagnostic,
  checkFile: ts.SourceFile,
  names: readonly string[],
): string | undefined {
  if (diagnostic.start === undefined) {
    return undefined;
  }
  const { line } = checkFile.getLineAndCharacterOfPosition(diagnostic.start);
  return names[line - CHECK_IMPORT_LINES - CHECK_PRELUDE.length];
}

/**
 * Names whose identity check failed. Only TS2344 on a check line means "not identical"; a limit
 * diagnostic is CHECKER_LIMIT, and any other diagnostic is a broken check program, which must stop
 * the comparison instead of passing for a changed type.
 */
export function failedCheckNames(
  diagnostics: readonly ts.Diagnostic[],
  checkFile: ts.SourceFile,
  names: readonly string[],
  candidatePath: string,
): Set<string> {
  const failed = new Set<string>();
  for (const diagnostic of diagnostics) {
    if (CHECKER_LIMIT_CODES.has(diagnostic.code)) {
      throw new HarnessError(
        HarnessErrorCode.CheckerLimit,
        `TypeScript stopped on ${candidatePath}: ${describeDiagnostic(diagnostic)}`,
      );
    }
    const name = checkedName(diagnostic, checkFile, names);
    if (diagnostic.code !== NOT_IDENTICAL_CODE || name === undefined) {
      throw new HarnessError(
        HarnessErrorCode.IdentityCheckInvalid,
        `Unexpected diagnostic in the type identity check: ${describeDiagnostic(diagnostic)}`,
      );
    }
    failed.add(name);
  }
  return failed;
}
