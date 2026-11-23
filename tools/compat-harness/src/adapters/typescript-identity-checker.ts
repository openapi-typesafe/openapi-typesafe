import { dirname, resolve } from "node:path";
import ts from "typescript";
import type { CheckedText, TypeDifferences, TypeIdentityChecker } from "../application/ports.ts";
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

/** `ExportedDeclarations` while it is being read. */
interface DeclarationMaps {
  readonly structural: Map<string, string>;
  readonly textual: Map<string, string>;
  readonly enums: Map<string, EnumDeclaration | null>;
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

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function parse({ path, text }: CheckedText, setParentNodes = false): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, setParentNodes, ts.ScriptKind.TS);
}

/**
 * Local names a file exports under the same name by a list (`enum S {}` then `export { S };`).
 * A renaming entry (`export { S as T }`) is left out: the declaration then has another name.
 */
function listExportedNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier !== undefined) {
      continue;
    }
    const clause = statement.exportClause;
    const elements = clause !== undefined && ts.isNamedExports(clause) ? clause.elements : [];
    for (const element of elements) {
      if (element.propertyName === undefined) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

/** The names an exported variable statement declares (`export const a = 1, b = 2`). */
function variableNames(statement: ts.VariableStatement): string[] {
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
  );
}

type NamedDeclaration = ts.EnumDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration;

function isNamedDeclaration(statement: ts.Statement): statement is NamedDeclaration {
  return (
    ts.isEnumDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement)
  );
}

function readExportedDeclarations(file: CheckedText): ExportedDeclarations {
  const sourceFile = parse(file);
  const listed = listExportedNames(sourceFile);
  const declarations: DeclarationMaps = {
    structural: new Map(),
    textual: new Map(),
    enums: new Map(),
  };
  for (const statement of sourceFile.statements) {
    const printed = (): string => printer.printNode(ts.EmitHint.Unspecified, statement, sourceFile);
    if (ts.isVariableStatement(statement) && hasExportModifier(statement)) {
      for (const name of variableNames(statement)) {
        declarations.textual.set(name, printed());
      }
    } else if (isNamedDeclaration(statement)) {
      const isExported = hasExportModifier(statement) || listed.has(statement.name.text);
      if (isExported) {
        addNamedDeclaration(declarations, statement, sourceFile, printed());
      }
    }
  }
  return declarations;
}

function addNamedDeclaration(
  declarations: DeclarationMaps,
  statement: NamedDeclaration,
  sourceFile: ts.SourceFile,
  printed: string,
): void {
  const name = statement.name.text;
  if (ts.isEnumDeclaration(statement)) {
    addEnumDeclaration(declarations.enums, statement, sourceFile, printed);
    declarations.textual.set(name, printed);
    return;
  }
  const isGeneric = (statement.typeParameters?.length ?? 0) > 0;
  (isGeneric ? declarations.textual : declarations.structural).set(name, printed);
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

/** Compiles the check file; both generated files are served from their texts, not from disk. */
function checkStructuralIdentity(
  golden: CheckedText,
  candidate: CheckedText,
  names: readonly string[],
): Set<string> {
  if (names.length === 0) {
    return new Set();
  }
  const text = checkText(golden.path, candidate.path, names);
  const checkFile = parse({ path: CHECK_FILE_NAME, text }, true);
  const served = new Map([
    [resolve(golden.path), golden],
    [resolve(candidate.path), candidate],
  ]);
  const host = ts.createCompilerHost(COMPILER_OPTIONS);
  const readSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const directoryExists = host.directoryExists?.bind(host);
  const servedDirectories = new Set([...served.keys()].map((path) => dirname(path)));
  // Module resolution asks for the files and their directories too: they need not be on disk.
  host.fileExists = (fileName) => served.has(resolve(fileName)) || fileExists(fileName);
  // A host without `directoryExists` makes TypeScript assume every directory exists.
  host.directoryExists = (name) =>
    servedDirectories.has(resolve(name)) || (directoryExists?.(name) ?? true);
  host.getSourceFile = (fileName, ...rest) => {
    if (fileName === CHECK_FILE_NAME) {
      return checkFile;
    }
    const file = served.get(resolve(fileName));
    return file === undefined ? readSourceFile(fileName, ...rest) : parse(file);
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

/**
 * TypeIdentityChecker over the TypeScript compiler API. Exported names present in only one file
 * count as different. Diagnostics inside the generated files themselves are ignored: only the check
 * file is inspected. Both files are checked as given, so the golden one is the text after the
 * intentional rewrites, the same text the text comparison saw.
 */
export class TypeScriptIdentityChecker implements TypeIdentityChecker {
  async findDifferentTypes(golden: CheckedText, candidate: CheckedText): Promise<TypeDifferences> {
    const goldenDeclarations = readExportedDeclarations(golden);
    const candidateDeclarations = readExportedDeclarations(candidate);
    const goldenNames = exportedNames(goldenDeclarations);
    const candidateNames = exportedNames(candidateDeclarations);
    const shared = [...goldenDeclarations.structural.keys()].filter((name) =>
      candidateDeclarations.structural.has(name),
    );
    const checkedCandidate = {
      path: candidate.path,
      text: aliasSharedEnums(
        candidate.text,
        candidateDeclarations.enums,
        goldenDeclarations.enums,
        golden.path,
      ),
    };
    const different = new Set([
      ...[...goldenNames].filter((name) => !candidateNames.has(name)),
      // Both directions, so a name that is generic in one file and not in the other is caught.
      ...differentTextualNames(goldenDeclarations.textual, candidateDeclarations.textual),
      ...differentTextualNames(candidateDeclarations.textual, goldenDeclarations.textual),
      ...runChecker(candidate.path, () =>
        checkStructuralIdentity(golden, checkedCandidate, shared),
      ),
    ]);
    const added = [...candidateNames].filter((name) => !goldenNames.has(name));
    return {
      changed: [...different].filter((name) => goldenNames.has(name)).sort(),
      added: added.sort(),
    };
  }
}

function exportedNames(declarations: ExportedDeclarations): Set<string> {
  return new Set([...declarations.structural.keys(), ...declarations.textual.keys()]);
}
