import { resolve } from "node:path";
import ts from "typescript";
import type { TypeDifferences, TypeIdentityChecker } from "../application/ports.ts";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";
import { CHECK_PRELUDE, failedCheckNames } from "./check-diagnostics.ts";
import { runChecker } from "./checker-limit.ts";
import {
  addEnumDeclaration,
  aliasSharedEnums,
  type EnumDeclaration,
  type EnumDeclarations,
} from "./shared-enum-aliases.ts";

/** Exported declarations of one generated file, split by how they can be compared. */
interface ExportedDeclarations {
  /** Non-generic interfaces and type aliases: compared with the strict identity check. */
  readonly structural: ReadonlyMap<string, string>;
  /**
   * Enums (nominal, so two declarations are never identical), generic types (a type parameter
   * cannot be passed to the check without arguments) and exported variables (runtime values such
   * as `--enum-values` arrays, which a type check does not see): compared by their printed
   * declaration text instead.
   */
  readonly textual: ReadonlyMap<string, string>;
  /** The exported enums, so the candidate can refer to the golden enum of the same text. */
  readonly enums: EnumDeclarations;
}

/** A generated file as the identity check program sees it. */
interface CheckedFile {
  readonly path: string;
  readonly text: string;
}

const CHECK_FILE_NAME = "/__compat_harness__/type-identity-check.ts";

const COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  allowImportingTsExtensions: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  types: [],
};

const printer = ts.createPrinter({ removeComments: true });

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function parse({ path, text }: CheckedFile, setParentNodes = false): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, setParentNodes, ts.ScriptKind.TS);
}

/** The names an exported variable statement declares (`export const a = 1, b = 2`). */
function variableNames(statement: ts.VariableStatement): string[] {
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
  );
}

function readExportedDeclarations(file: CheckedFile): ExportedDeclarations {
  const sourceFile = parse(file);
  const structural = new Map<string, string>();
  const textual = new Map<string, string>();
  const enums = new Map<string, EnumDeclaration | null>();
  for (const statement of sourceFile.statements.filter(isExported)) {
    const printed = printer.printNode(ts.EmitHint.Unspecified, statement, sourceFile);
    if (ts.isVariableStatement(statement)) {
      for (const name of variableNames(statement)) {
        textual.set(name, printed);
      }
    } else if (ts.isEnumDeclaration(statement)) {
      addEnumDeclaration(enums, statement, sourceFile, printed);
      textual.set(statement.name.text, printed);
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      const isGeneric = (statement.typeParameters?.length ?? 0) > 0;
      (isGeneric ? textual : structural).set(statement.name.text, printed);
    }
  }
  return { structural, textual, enums };
}

function checkText(goldenPath: string, candidatePath: string, names: readonly string[]): string {
  return [
    `import type * as __Golden from ${JSON.stringify(goldenPath)};`,
    `import type * as __Candidate from ${JSON.stringify(candidatePath)};`,
    ...CHECK_PRELUDE,
    ...names.map(
      (name, index) =>
        `type __Check${index} = __Expect<__Identical<__Golden.${name}, __Candidate.${name}>>;`,
    ),
  ].join("\n");
}

/** Compiles the check file; the candidate is served from `candidate.text`, not from disk. */
function checkStructuralIdentity(
  goldenPath: string,
  candidate: CheckedFile,
  names: readonly string[],
): Set<string> {
  if (names.length === 0) {
    return new Set();
  }
  const text = checkText(goldenPath, candidate.path, names);
  const checkFile = parse({ path: CHECK_FILE_NAME, text }, true);
  const host = ts.createCompilerHost(COMPILER_OPTIONS);
  const readSourceFile = host.getSourceFile.bind(host);
  const resolvedCandidatePath = resolve(candidate.path);
  host.getSourceFile = (fileName, ...rest) => {
    if (fileName === CHECK_FILE_NAME) {
      return checkFile;
    }
    const isCandidate = resolve(fileName) === resolvedCandidatePath;
    return isCandidate ? parse(candidate) : readSourceFile(fileName, ...rest);
  };
  const program = ts.createProgram([CHECK_FILE_NAME], COMPILER_OPTIONS, host);
  return failedCheckNames(
    program.getSemanticDiagnostics(checkFile),
    checkFile,
    names,
    candidate.path,
  );
}

function differentTextualNames(
  golden: ReadonlyMap<string, string>,
  candidate: ReadonlyMap<string, string>,
): string[] {
  return [...golden]
    .filter(([name, printed]) => candidate.get(name) !== printed)
    .map(([name]) => name);
}

function readExistingFile(path: string): string {
  const text = ts.sys.readFile(path);
  if (text === undefined) {
    throw new HarnessError(HarnessErrorCode.StoredFileInvalid, `Generated file not found: ${path}`);
  }
  return text;
}

/**
 * TypeIdentityChecker over the TypeScript compiler API. Exported names present in only one file
 * count as different. Diagnostics inside the generated files themselves are ignored: only the check
 * file is inspected.
 */
export class TypeScriptIdentityChecker implements TypeIdentityChecker {
  readonly #readText: (path: string) => string;

  constructor(readText: (path: string) => string = readExistingFile) {
    this.#readText = readText;
  }

  async findDifferentTypes(goldenPath: string, candidatePath: string): Promise<TypeDifferences> {
    const candidateFile = { path: candidatePath, text: this.#readText(candidatePath) };
    const golden = readExportedDeclarations({ path: goldenPath, text: this.#readText(goldenPath) });
    const candidate = readExportedDeclarations(candidateFile);
    const goldenNames = new Set([...golden.structural.keys(), ...golden.textual.keys()]);
    const candidateNames = new Set([...candidate.structural.keys(), ...candidate.textual.keys()]);
    const shared = [...golden.structural.keys()].filter((name) => candidate.structural.has(name));
    const checkedCandidate = {
      path: candidatePath,
      text: aliasSharedEnums(candidateFile.text, candidate.enums, golden.enums, goldenPath),
    };
    const different = new Set([
      ...[...goldenNames].filter((name) => !candidateNames.has(name)),
      // Both directions, so a name that is generic in one file and not in the other is caught.
      ...differentTextualNames(golden.textual, candidate.textual),
      ...differentTextualNames(candidate.textual, golden.textual),
      ...runChecker(candidatePath, () =>
        checkStructuralIdentity(goldenPath, checkedCandidate, shared),
      ),
    ]);
    const added = [...candidateNames].filter((name) => !goldenNames.has(name));
    return {
      changed: [...different].filter((name) => goldenNames.has(name)).sort(),
      added: added.sort(),
    };
  }
}
