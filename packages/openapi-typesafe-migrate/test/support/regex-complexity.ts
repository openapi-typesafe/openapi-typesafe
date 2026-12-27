import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import ts from "@typescript/typescript6";
import { checkSync } from "recheck";

/**
 * The time a regular expression takes on its worst input, as recheck finds it: by automata
 * theory, or by a seeded search for slow inputs where the expression has back references. It
 * counts the steps of its own matcher, so the verdict is the same on any machine, unlike a
 * timing of one long input. The pure JavaScript backend (vitest.config.ts) gives the same
 * steps on every system.
 */
const RECHECK_PARAMETERS = { checker: "auto", randomSeed: 1, timeout: null } as const;
export const SAFE = "safe";
/**
 * recheck's fuzzing takes seconds of CPU over the package, and many times that under coverage
 * on a busy machine. The verdict counts recheck's steps, not time, so this bound is only a stop
 * for a hung check, far above any run.
 */
export const RECHECK_TEST_TIMEOUT_MS = 300_000;

/** A regular expression of a source file: its source and flags, and where it is written. */
export interface FoundRegex {
  readonly source: string;
  readonly flags: string;
  readonly place: string;
}

/** The regular expressions of a source file, and the `RegExp` calls whose text is not constant. */
export interface FileRegexes {
  readonly regexes: readonly FoundRegex[];
  readonly unread: readonly string[];
}

const SOURCE_EXTENSION = ".ts";
const SCRIPT_EXTENSION_RE = /\.js$/;
const REGEXP = "RegExp";
const JOIN = "join";
const SOURCE = "source";
const RAW_TAG = "String.raw";

/** A constant value of the source: a text, or a list of texts. */
type Constant = string | readonly string[] | undefined;

/** A source file of the package, parsed. */
const parsed = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);

/** The TypeScript files under a folder, however deep. */
export function sourcesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return sourcesUnder(path);
    }
    return entry.name.endsWith(SOURCE_EXTENSION) ? [path] : [];
  });
}

/** The `const` of a file named `name` that is declared at the top of the file, if any. */
function topConstant(file: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const statement of file.statements) {
    const isConst =
      ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
    for (const declaration of isConst ? statement.declarationList.declarations : []) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        return declaration.initializer;
      }
    }
  }
  return undefined;
}

/** The file and name that an import of `name` brings in, if a relative import does. */
function importedFrom(file: ts.SourceFile, name: string): [ts.SourceFile, string] | undefined {
  for (const statement of file.statements) {
    const bindings = ts.isImportDeclaration(statement)
      ? statement.importClause?.namedBindings
      : undefined;
    const found =
      bindings && ts.isNamedImports(bindings)
        ? bindings.elements.find((element) => element.name.text === name)
        : undefined;
    const specifier = (statement as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral;
    if (found !== undefined && specifier.text.startsWith(".")) {
      const path = resolve(dirname(file.fileName), specifier.text);
      const imported = parsed(path.replace(SCRIPT_EXTENSION_RE, SOURCE_EXTENSION));
      return [imported, found.propertyName?.text ?? name];
    }
  }
  return undefined;
}

/** The value of a constant named in a file: its own `const`, or one it imports. */
function namedConstant(file: ts.SourceFile, name: string): Constant {
  const own = topConstant(file, name);
  if (own !== undefined) {
    return constantOf(file, own);
  }
  const imported = importedFrom(file, name);
  return imported && namedConstant(imported[0], imported[1]);
}

/** The text of a template, cooked or raw (`String.raw`), when every part of it is constant. */
function templateText(file: ts.SourceFile, node: ts.TemplateLiteral, isRaw: boolean): Constant {
  const text = (part: ts.TemplateLiteralLikeNode): string =>
    isRaw ? (part.rawText ?? part.text) : part.text;
  if (ts.isNoSubstitutionTemplateLiteral(node)) {
    return text(node);
  }
  const parts = [text(node.head)];
  for (const span of node.templateSpans) {
    const value = constantOf(file, span.expression);
    if (typeof value !== "string") {
      return undefined;
    }
    parts.push(value, text(span.literal));
  }
  return parts.join("");
}

/** The value of a call or property that the source builds regular expressions with. */
function builtConstant(file: ts.SourceFile, node: ts.Expression): Constant {
  if (ts.isPropertyAccessExpression(node) && node.name.text === SOURCE) {
    const regex = ts.isIdentifier(node.expression)
      ? topConstant(file, node.expression.text)
      : undefined;
    return regex && ts.isRegularExpressionLiteral(regex) ? literalParts(regex.text)[0] : undefined;
  }
  const isJoin =
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === JOIN;
  if (!isJoin) {
    return undefined;
  }
  const list = constantOf(file, (node.expression as ts.PropertyAccessExpression).expression);
  const separator = node.arguments[0] && constantOf(file, node.arguments[0]);
  return Array.isArray(list) && typeof separator === "string" ? list.join(separator) : undefined;
}

/** The value of an expression when the source gives it by constants alone, else undefined. */
function constantOf(file: ts.SourceFile, node: ts.Expression): Constant {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return templateText(file, node, false);
  }
  if (ts.isTaggedTemplateExpression(node) && node.tag.getText(file) === RAW_TAG) {
    return templateText(file, node.template, true);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return constantOf(file, node.expression);
  }
  if (ts.isIdentifier(node)) {
    return namedConstant(file, node.text);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const items = node.elements.map((element) => constantOf(file, element));
    return items.every((item) => typeof item === "string") ? (items as string[]) : undefined;
  }
  const isPlus = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
  if (isPlus) {
    const [left, right] = [constantOf(file, node.left), constantOf(file, node.right)];
    return typeof left === "string" && typeof right === "string" ? left + right : undefined;
  }
  return builtConstant(file, node);
}

/** The source and flags of a regular expression literal (`/a+/g`). */
function literalParts(literal: string): [string, string] {
  const flagsStart = literal.lastIndexOf("/");
  return [literal.slice(1, flagsStart), literal.slice(flagsStart + 1)];
}

/** Whether a node calls `RegExp`, with `new` or without. */
const isRegExpCall = (node: ts.Node): node is ts.NewExpression | ts.CallExpression =>
  (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === REGEXP;

/** The regular expressions of a source file: its literals and its constant `RegExp` calls. */
export function regexesOf(path: string, root: string): FileRegexes {
  const file = parsed(path);
  const regexes: FoundRegex[] = [];
  const unread: string[] = [];
  const placeOf = (node: ts.Node): string =>
    `${path.slice(root.length + 1).replaceAll(sep, "/")}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node): void => {
    if (ts.isRegularExpressionLiteral(node)) {
      const [source, flags] = literalParts(node.text);
      regexes.push({ source, flags, place: placeOf(node) });
    }
    if (isRegExpCall(node)) {
      const [pattern, flagsArgument] = node.arguments ?? [];
      const source = pattern && constantOf(file, pattern);
      const flags = flagsArgument === undefined ? "" : constantOf(file, flagsArgument);
      const isConstant = typeof source === "string" && typeof flags === "string";
      if (isConstant) {
        regexes.push({ source, flags, place: placeOf(node) });
      } else {
        unread.push(placeOf(node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { regexes, unread };
}

/** How the time of a regular expression grows: `safe`, or recheck's summary. */
export function regexVerdict(source: string, flags: string): string {
  const result = checkSync(source, flags, RECHECK_PARAMETERS);
  if (result.status === SAFE) {
    return SAFE;
  }
  return "complexity" in result ? `${result.status}: ${result.complexity.summary}` : result.status;
}
