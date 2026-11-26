import ts from "typescript";

/**
 * The places a script reads a clock, found in its syntax tree, so that no spelling slips past a
 * pattern: `performance` in any form (`performance.now()`, `performance["now"]()`, a
 * destructuring, `perf_hooks`), `new Date` and `Date()`, `Date.now`, `process.uptime`, `hrtime`,
 * `cpuUsage`, and the generator's own clock port, `monotonicNow`.
 */

/** Modules whose only use is reading a clock. */
const CLOCK_MODULES = new Set(["perf_hooks", "node:perf_hooks"]);
/** Names that read a clock wherever they are used. */
const CLOCK_NAMES = new Set(["performance", "hrtime", "cpuUsage", "uptime", "monotonicNow"]);
const DATE = "Date";
const NOW = "now";

/** The name a property access or an element access with a string key reads. */
function accessedName(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return node.argumentExpression.text;
  }
  return null;
}

/** Whether a node is `Date.now` or `Date["now"]`. */
function isDateNow(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) {
    return false;
  }
  const base = node.expression;
  return ts.isIdentifier(base) && base.text === DATE && accessedName(node) === NOW;
}

/** Whether a node creates or calls `Date`: both read the clock without an argument. */
function isDateCall(node: ts.Node): boolean {
  const isCall = ts.isNewExpression(node) || ts.isCallExpression(node);
  return isCall && ts.isIdentifier(node.expression) && node.expression.text === DATE;
}

/** Whether a node imports or requires a clock module. */
function isClockModule(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && CLOCK_MODULES.has(node.text);
}

/** Whether a node names a clock: as an identifier, a property or a string key. */
function isClockName(node: ts.Node): boolean {
  const name = ts.isIdentifier(node) || ts.isPrivateIdentifier(node) ? node.text : accessedName(node);
  return name !== null && CLOCK_NAMES.has(name);
}

/** Whether a node reads a clock. */
function isClockRead(node: ts.Node): boolean {
  return isClockModule(node) || isClockName(node) || isDateNow(node) || isDateCall(node);
}

/** The clock reads of a script, each as its line and text. */
export function clockReads(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isClockRead(node)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push(`${path}:${line + 1}: ${node.getText(source)}`);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
