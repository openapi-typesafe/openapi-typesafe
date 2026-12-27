import ts from "typescript";
import { isStringLike } from "./string-types.js";

/**
 * The reads of text in scanned-text.ts, the one module that holds the text as a string: each
 * member of a string it reads (`text.slice`), and each call it hands a string to
 * (`pattern.exec(text)`), named with the function or method it stands in. Its test compares them
 * with the reads that each counted method is known to make, so a new read of a string (asking
 * the growing hidden text `endsWith` for each range) fails until its cost is weighed (ADR-033).
 */

const CONSTRUCTOR = "constructor";
const MODULE_OWNER = "module";

/** The name of the function, method or accessor that `node` stands in, or `module`. */
function ownerOf(node: ts.Node): string {
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    const named = parent as ts.Node & { readonly name?: ts.Node };
    if (ts.isConstructorDeclaration(parent)) {
      return CONSTRUCTOR;
    }
    if (ts.isFunctionLike(parent) && named.name !== undefined) {
      return named.name.getText();
    }
  }
  return MODULE_OWNER;
}

/** Each read of text in `file`, as `owner: read`, in the order they stand. */
export function textReadsOf(file: ts.SourceFile, checker: ts.TypeChecker): string[] {
  const reads: string[] = [];
  const holdsText = (node: ts.Node) => isStringLike(checker, checker.getTypeAtLocation(node));
  const visit = (node: ts.Node): void => {
    const isMember = ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
    if (isMember && holdsText(node.expression)) {
      reads.push(`${ownerOf(node)}: ${node.getText(file)}`);
    } else if (ts.isCallExpression(node) && node.arguments.some(holdsText)) {
      reads.push(`${ownerOf(node)}: ${node.expression.getText(file)}()`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return reads;
}
