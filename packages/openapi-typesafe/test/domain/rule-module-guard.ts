import ts from "typescript";
import { isStringLike } from "./string-types.js";

/**
 * Checks of the two modules that the reading modules take their rules and patterns from
 * (ADR-033). A rule of url-syntax.ts gets parts of the text as strings through
 * `ScannedText.holds`, which counts them, so it must read each part once and keep nothing:
 * - no `let` or `var`, no assignment and no `++` or `--`, so no rule keeps a part for later;
 * - no import, so no rule hands a part to a module that the checks do not see;
 * - in a function, no loop, no inner function, no regular expression literal, no spread, no
 *   member or index of a string (`part.slice`, `part[i]`), and no call or `new` but the URL
 *   parser's `URL.canParse`, which reads its input once.
 * url-patterns.ts makes no class: a subclass of `RegExp` or `CharacterClass` could read around
 * the count in its own `exec` or `firstIn`.
 */

/** The one call a rule may make: the URL parser reads its input once. */
const ALLOWED_CALLS: ReadonlySet<string> = new Set(["URL.canParse"]);
const BLOCK_SCOPED = ts.NodeFlags.Let | ts.NodeFlags.Const;
const ASSIGNMENTS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);
const UPDATES = new Set([ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken]);

/** What is wrong with `node` wherever it stands in the rule module, or undefined. */
function anywhereViolation(node: ts.Node): string | undefined {
  if (ts.isImportDeclaration(node)) {
    return "an import";
  }
  if (ts.isVariableDeclarationList(node) && (node.flags & BLOCK_SCOPED) !== ts.NodeFlags.Const) {
    return "a variable that is not const";
  }
  if (ts.isBinaryExpression(node) && ASSIGNMENTS.has(node.operatorToken.kind)) {
    return "an assignment";
  }
  const isUpdate = ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node);
  return isUpdate && UPDATES.has(node.operator) ? "an update" : undefined;
}

/** What is wrong with `node` inside a function of the rule module, or undefined. */
function inFunctionViolation(node: ts.Node, checker: ts.TypeChecker): string | undefined {
  if (ts.isIterationStatement(node, false)) {
    return "a loop";
  }
  if (ts.isFunctionLike(node)) {
    return "an inner function";
  }
  if (ts.isRegularExpressionLiteral(node) || ts.isSpreadElement(node)) {
    return ts.isSpreadElement(node) ? "a spread" : "a regular expression literal";
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const owner = checker.getTypeAtLocation(node.expression);
    return isStringLike(checker, owner) ? "a member of a string" : undefined;
  }
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
    return ALLOWED_CALLS.has(node.expression.getText()) ? undefined : "a call";
  }
  return undefined;
}

/** The violations of a rule module: url-syntax.ts, or a test fixture of it. */
export function ruleModuleViolations(file: ts.SourceFile, checker: ts.TypeChecker): string[] {
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${line + 1}: ${what}: ${node.getText(file)}`);
  };
  const visit = (node: ts.Node, isInFunction: boolean): void => {
    const violation =
      anywhereViolation(node) ?? (isInFunction ? inFunctionViolation(node, checker) : undefined);
    if (violation !== undefined) {
      report(node, violation);
    }
    const isFunctionBody = ts.isFunctionLike(node) || isInFunction;
    ts.forEachChild(node, (child) => visit(child, isFunctionBody && !ts.isTypeNode(child)));
  };
  ts.forEachChild(file, (child) => visit(child, false));
  return found;
}

/** The classes of a pattern module: url-patterns.ts makes none (see above). */
export function patternModuleClasses(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isClassLike(node)) {
      found.push(node.getText(file).split(/\r?\n/)[0] ?? "");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
