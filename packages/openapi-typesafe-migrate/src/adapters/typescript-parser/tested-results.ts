import ts from "@typescript/typescript6";
import { pushTo } from "../../domain/list-append.js";

/**
 * Whether a script uses nothing of the result of a call but whether it is there: the call is a
 * statement (`execSync("which x")` in a `try`), or stands in a condition, itself or by the name
 * of a variable that only conditions read.
 */

/** The members that give the result itself in another form, or its success. */
const RESULT_MEMBERS: ReadonlySet<string> = new Set([
  ...["toString", "trim", "length", "stdout", "status", "exitCode", "error"],
]);
/** The members that say only whether the command worked. */
const SUCCESS_MEMBERS: ReadonlySet<string> = new Set(["status", "exitCode", "error"]);
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ...[ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken],
  ...[ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken],
  ...[ts.SyntaxKind.GreaterThanToken],
]);

export class TestedResults {
  /** The names of the file in order, read once: where each stands. */
  private names: Map<string, ts.Identifier[]> | undefined;
  private readonly known = new Map<string, boolean>();
  private readonly file: ts.SourceFile;

  constructor(file: ts.SourceFile) {
    this.file = file;
  }

  /** Whether the file only tests the result of a call (above). */
  isTested(call: ts.CallExpression): boolean {
    const isStatement = ts.isExpressionStatement(call.parent) || ts.isVoidExpression(call.parent);
    const isAsked = call.arguments.some((value) => ts.isFunctionLike(value));
    return isStatement ? !isAsked : this.isCondition(call);
  }

  /** Whether the file gives a name a value apart from where it is declared. */
  isAssigned(name: string): boolean {
    this.names ??= namesOf(this.file);
    return (this.names.get(name) ?? []).some(
      ({ parent, pos }) =>
        ts.isBinaryExpression(parent) &&
        parent.left.pos === pos &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken,
    );
  }

  private isCondition(value: ts.Node): boolean {
    let node = value;
    for (;;) {
      const { parent } = node;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
        const member = parent.name.text;
        if (SUCCESS_MEMBERS.has(member) || !RESULT_MEMBERS.has(member)) {
          return SUCCESS_MEMBERS.has(member);
        }
      } else if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        return this.isOnlyTested(parent.name);
      } else if (!this.isWrapper(parent, node)) {
        return isTest(parent, node);
      }
      node = parent;
    }
  }

  private isWrapper(parent: ts.Node, node: ts.Node): boolean {
    const isCalled = ts.isCallExpression(parent) && parent.expression === node;
    return isCalled || ts.isParenthesizedExpression(parent) || ts.isAwaitExpression(parent);
  }

  /** Whether every other place of a name in the file is a condition. */
  private isOnlyTested(name: ts.Identifier): boolean {
    const known = this.known.get(name.text);
    if (known !== undefined) {
      return known;
    }
    this.names ??= namesOf(this.file);
    // A name that is read by its own value (`x = x.trim()`) ends here.
    this.known.set(name.text, false);
    const uses = (this.names.get(name.text) ?? []).filter((one) => one !== name);
    const isTested =
      uses.length > 0 &&
      uses.every((use) => !ts.isVariableDeclaration(use.parent) && this.isCondition(use));
    this.known.set(name.text, isTested);
    return isTested;
  }
}

/** Whether `node` is what `parent` tests. */
function isTest(parent: ts.Node, node: ts.Node): boolean {
  if (ts.isIfStatement(parent) || ts.isWhileStatement(parent)) {
    return parent.expression === node;
  }
  if (ts.isBinaryExpression(parent)) {
    return COMPARISONS.has(parent.operatorToken.kind);
  }
  const isNot =
    ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken;
  return isNot || (ts.isConditionalExpression(parent) && parent.condition === node);
}

function namesOf(file: ts.SourceFile): Map<string, ts.Identifier[]> {
  const names = new Map<string, ts.Identifier[]>();
  const pending: ts.Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isIdentifier(node)) {
      pushTo(names, node.text, node);
    }
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return names;
}
