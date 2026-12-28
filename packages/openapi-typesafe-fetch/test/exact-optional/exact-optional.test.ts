import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Types that must compile under `exactOptionalPropertyTypes`, which the package's own tsconfig does
 * not set: there an optional property that is `undefined` must say `| undefined` in its type.
 */

const QUERY_OPTIONS_SOURCE = fileURLToPath(new URL("./query-options.ts", import.meta.url));
const CLIENT_OPTIONS_SOURCE = fileURLToPath(new URL("./client-options.ts", import.meta.url));
const PARSE_AS_OPTIONS_SOURCE = fileURLToPath(new URL("./parse-as-options.ts", import.meta.url));

const EXACT_OPTIONAL_OPTIONS: ts.CompilerOptions = {
  strict: true,
  exactOptionalPropertyTypes: true,
  noEmit: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
  types: [],
};

function diagnosticsOf(fileName: string): string[] {
  const program = ts.createProgram([fileName], EXACT_OPTIONAL_OPTIONS);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

describe("exactOptionalPropertyTypes", () => {
  it("QuerySerializerOptions with undefined options compiles", () => {
    const diagnostics = diagnosticsOf(QUERY_OPTIONS_SOURCE);

    expect(diagnostics).toEqual([]);
  });

  it("client and request options set to undefined compile", () => {
    const diagnostics = diagnosticsOf(CLIENT_OPTIONS_SOURCE);

    expect(diagnostics).toEqual([]);
  });

  it("ParseAsResponse of an optional parseAs without undefined includes the JSON body", () => {
    const diagnostics = diagnosticsOf(PARSE_AS_OPTIONS_SOURCE);

    expect(diagnostics).toEqual([]);
  });
});
