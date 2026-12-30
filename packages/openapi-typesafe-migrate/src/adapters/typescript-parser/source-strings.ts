import ts from "@typescript/typescript6";
import type { SourceStringScanner } from "../../application/ports.js";
import type { HostCommand } from "../../domain/host-scripts.js";
import type { SourceString } from "../../domain/source-migration.js";
import { commandCalls } from "./command-calls.js";
import { parsedDeepEnough } from "./parse-depth.js";
import { plainScriptKind, type ScriptRegion, scriptRegions } from "./script-regions.js";

/**
 * The SourceStringScanner port on the TypeScript 6 parser (ADR-015). It finds every string
 * literal of a file's scripts, JSDoc types included, and the `/// <reference types>` directives,
 * and tells module specifiers from other strings by the syntax around them.
 */

const REQUIRE = "require";
const RESOLVE = "resolve";
/** Methods of vitest's `vi` whose first argument is a module. */
const VITEST_METHODS: ReadonlySet<string> = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);
/** Methods of `jest` whose first argument is a module, older names included. */
const JEST_METHODS: ReadonlySet<string> = new Set([
  "mock",
  "doMock",
  "unmock",
  "dontMock",
  "deepUnmock",
  "setMock",
  "requireActual",
  "requireMock",
  "createMockFromModule",
  "genMockFromModule",
  "unstable_mockModule",
  "unstable_unmockModule",
]);
/** `vi.mock`, `jest.setMock`, bun's `mock.module` and `require.resolve`, by object. */
const MODULE_METHODS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["vi", VITEST_METHODS],
  ["jest", JEST_METHODS],
  ["mock", new Set(["module"])],
  [REQUIRE, new Set([RESOLVE])],
]);

function isIdentifierNamed(node: ts.Node, name: string): boolean {
  return ts.isIdentifier(node) && node.text === name;
}

/** The module methods, and `import.meta.resolve`. */
function isModuleMethod(callee: ts.PropertyAccessExpression): boolean {
  const object = callee.expression;
  const method = callee.name.text;
  if (ts.isIdentifier(object)) {
    return MODULE_METHODS.get(object.text)?.has(method) ?? false;
  }
  return method === RESOLVE && ts.isMetaProperty(object);
}

/** Calls whose first argument is a module: `import()`, `require()` and the module methods. */
function isModuleCall(call: ts.CallExpression): boolean {
  const callee = call.expression;
  if (callee.kind === ts.SyntaxKind.ImportKeyword || isIdentifierNamed(callee, REQUIRE)) {
    return true;
  }
  return ts.isPropertyAccessExpression(callee) && isModuleMethod(callee);
}

function isModuleSpecifier(literal: ts.StringLiteralLike | ts.TemplateExpression): boolean {
  const parent = literal.parent;
  if (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isJSDocImportTag(parent)
  ) {
    return parent.moduleSpecifier === literal;
  }
  if (ts.isCallExpression(parent)) {
    return parent.arguments[0] === literal && isModuleCall(parent);
  }
  if (ts.isModuleDeclaration(parent)) {
    return parent.name === literal;
  }
  // `import("openapi-fetch").Client` in a type, also in a JSDoc type of a JavaScript file.
  if (ts.isLiteralTypeNode(parent)) {
    return ts.isImportTypeNode(parent.parent);
  }
  return ts.isExternalModuleReference(parent);
}

type FoundStrings = Map<number, SourceString>;

/** The value of a string literal; the text between the backticks of a template with `${…}`. */
function stringValue(node: ts.StringLiteralLike | ts.TemplateExpression, file: ts.SourceFile) {
  return ts.isTemplateExpression(node)
    ? file.text.slice(node.getStart(file) + 1, node.getEnd() - 1)
    : node.text;
}

/** Adds the string literals under `root` to `found`; `file` starts at `offset` in the file. */
function collectStrings(
  root: ts.Node,
  file: ts.SourceFile,
  offset: number,
  found: FoundStrings,
): void {
  const visit = (node: ts.Node): void => {
    // A template with substitutions (`npx openapi-typescript ${spec}`) gives its text as written,
    // `${…}` included: the specifier rename then keeps the substitutions, and a command in it is
    // reported with them.
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      // The value starts after the opening quote and ends before the closing one.
      const start = offset + node.getStart(file) + 1;
      const end = offset + node.getEnd() - 1;
      found.set(start, {
        start,
        end,
        value: stringValue(node, file),
        isModuleSpecifier: isModuleSpecifier(node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
}

/**
 * Every comment of a parsed file. Comments are the trivia in front of tokens, so the ranges in
 * front of each token cover them all, also where no node owns a JSDoc block. A trailing range
 * ends at the first line break and a leading one starts after it, so a token needs both. JSX text
 * is not trivia, and the JSDoc nodes are read from their comments, so neither is walked.
 */
function commentRanges(file: ts.SourceFile): ts.CommentRange[] {
  const ranges = new Map<number, ts.CommentRange>();
  const add = (found: ts.CommentRange[] | undefined): void => {
    for (const range of found ?? []) {
      ranges.set(range.pos, range);
    }
  };
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      return;
    }
    const children = node.getChildren(file).filter((child) => !ts.isJSDoc(child));
    if (children.length === 0) {
      add(ts.getTrailingCommentRanges(file.text, node.pos));
      add(ts.getLeadingCommentRanges(file.text, node.pos));
    }
    children.forEach(visit);
  };
  visit(file);
  return [...ranges.values()];
}

const JSDOC_START = "/**";
const EMPTY_BLOCK_COMMENT = "/**/";
/** A statement for an isolated JSDoc block to belong to, so that the parser reads the block. */
const JSDOC_HOST = "\nvar host;";
const JSDOC_FILE_NAME = "jsdoc.js";

/**
 * Adds the strings of one JSDoc block. The parser reads only the last block before a node it
 * keeps JSDoc for, so each block is parsed on its own, in front of a statement of its own.
 */
function collectJsDocStrings(comment: string, offset: number, found: FoundStrings): void {
  const text = `${comment}${JSDOC_HOST}`;
  const file = ts.createSourceFile(JSDOC_FILE_NAME, text, ts.ScriptTarget.Latest, true);
  const host = file.statements[0] as ts.Statement;
  for (const doc of ts.getJSDocCommentsAndTags(host)) {
    collectStrings(doc, file, offset, found);
  }
}

function literalStrings(file: ts.SourceFile, offset: number): FoundStrings {
  const found: FoundStrings = new Map();
  collectStrings(file, file, offset, found);
  for (const range of commentRanges(file)) {
    const comment = file.text.slice(range.pos, range.end);
    if (comment.startsWith(JSDOC_START) && comment !== EMPTY_BLOCK_COMMENT) {
      collectJsDocStrings(comment, offset + range.pos, found);
    }
  }
  return found;
}

function regionStrings(region: ScriptRegion, path: string): SourceString[] {
  const file = ts.createSourceFile(path, region.text, ts.ScriptTarget.Latest, true, region.kind);
  const found = literalStrings(file, region.offset);
  for (const reference of file.typeReferenceDirectives) {
    const start = region.offset + reference.pos;
    const end = region.offset + reference.end;
    found.set(start, { start, end, value: reference.fileName, isModuleSpecifier: true });
  }
  return [...found.values()];
}

class TypescriptSourceStringScanner implements SourceStringScanner {
  scan(text: string, path: string): SourceString[] {
    return parsedDeepEnough(path, () =>
      scriptRegions(text, path)
        .flatMap((region) => regionStrings(region, path))
        .sort((left, right) => left.start - right.start),
    );
  }

  commands(text: string, path: string): HostCommand[] {
    const kind = plainScriptKind(path);
    // A component or a document runs in a browser or a build, which starts no command.
    return kind === undefined
      ? []
      : parsedDeepEnough(path, () =>
          commandCalls(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)),
        );
  }
}

/** A source string scanner that parses each script with the TypeScript 6 parser. */
export function createTypescriptStringScanner(): SourceStringScanner {
  return new TypescriptSourceStringScanner();
}
