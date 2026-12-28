import ts from "typescript";

/** The functions of Vitest that take a time limit: a number after the callback, or an option. */
const LIMITED_CALLS = new Set(["it", "test", "describe", "beforeAll", "beforeEach", "afterAll", "afterEach"]);
const TIMEOUT_OPTION = "timeout";

/** The name a call starts with: `it` of `it(…)`, `it.each(…)(…)` and `describe.skipIf(…)(…)`. */
function calledName(expression) {
  let called = expression;
  while (!ts.isIdentifier(called)) {
    if (!ts.isCallExpression(called) && !ts.isPropertyAccessExpression(called)) {
      return undefined;
    }
    called = called.expression;
  }
  return called.text;
}

/** The numbers that a file gives a name with `const NAME = 1_000`. */
function numberConstants(source) {
  const constants = new Map();
  const visit = (node) => {
    const initializer = ts.isVariableDeclaration(node) ? node.initializer : undefined;
    if (initializer !== undefined && ts.isNumericLiteral(initializer)) {
      constants.set(node.name.getText(source), Number(initializer.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return constants;
}

/** The node that gives a call its limit, if it has one: its last argument, or an option of it. */
function limitNode(call) {
  const last = call.arguments.at(-1);
  if (call.arguments.length > 1 && last !== undefined && !ts.isObjectLiteralExpression(last)) {
    if (ts.isNumericLiteral(last) || ts.isIdentifier(last)) {
      return last;
    }
  }
  const options = call.arguments.filter(ts.isObjectLiteralExpression);
  const option = options
    .flatMap(({ properties }) => [...properties])
    .find((property) => ts.isPropertyAssignment(property) && property.name.getText() === TIMEOUT_OPTION);
  return option?.initializer;
}

/**
 * The time limits that the tests and hooks of a file set for themselves, each with its line. A
 * limit is read where it is a number or a constant of the file; one that is imported or computed
 * is not.
 */
export function ownLimitsOf(path, text) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const constants = numberConstants(source);
  const limits = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && LIMITED_CALLS.has(calledName(node.expression) ?? "")) {
      const limit = limitNode(node);
      const milliseconds =
        limit !== undefined && ts.isNumericLiteral(limit)
          ? Number(limit.text)
          : constants.get(limit?.getText(source) ?? "");
      if (milliseconds !== undefined) {
        const { line } = source.getLineAndCharacterOfPosition(limit.getStart(source));
        limits.push({ line: line + 1, milliseconds });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return limits;
}
