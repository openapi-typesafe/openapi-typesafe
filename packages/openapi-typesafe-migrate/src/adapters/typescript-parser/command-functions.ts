import ts from "@typescript/typescript6";
import { createChecker } from "./file-bindings.js";
import { unwrapped } from "./generator-calls.js";
import type { TestedResults } from "./tested-results.js";

/**
 * The functions of Node.js that run a command, and what an expression of a file refers to: such a
 * function, or their module. A name is followed by scope to its `import`, its `require` or its
 * `promisify`, so a method of another object (`pattern.exec`) and a function that the file
 * declares itself (`run`) are none.
 */

/** How a function takes its command: a line of a shell, or a program with the list of its words. */
export type CommandForm = "line" | "program";

/** What an expression refers to: a function that runs commands, by its form, or their module. */
type CommandValue = CommandForm | "module";

const MODULES: ReadonlySet<string> = new Set(["child_process", "node:child_process"]);
const FUNCTIONS: ReadonlyMap<string, CommandForm> = new Map([
  ["exec", "line"],
  ["execSync", "line"],
  ["execFile", "program"],
  ["execFileSync", "program"],
  ["spawn", "program"],
  ["spawnSync", "program"],
]);
const PROMISIFY = "promisify";
const REQUIRE = "require";

const isNamed = (node: ts.Node, name: string): boolean =>
  ts.isIdentifier(node) && node.text === name;

/** The module that `name` imports, if it runs commands. */
const moduleOf = (name: ts.Expression | undefined): CommandValue | undefined =>
  name !== undefined && ts.isStringLiteralLike(name) && MODULES.has(name.text)
    ? "module"
    : undefined;

const memberOf = (value: CommandValue | undefined, name: string): CommandValue | undefined =>
  value === "module" ? FUNCTIONS.get(name) : undefined;

/** Resolves the expressions of one file (above). */
export class CommandFunctions {
  private readonly checker: ts.TypeChecker;
  private readonly results: TestedResults;
  /** The value of each declaration read; none yet while it is read, so one set from itself ends. */
  private readonly known = new Map<ts.Node, CommandValue | undefined>();

  constructor(file: ts.SourceFile, results: TestedResults) {
    this.results = results;
    this.checker = createChecker(file);
  }

  /** The form of the function that a call names, or undefined where it runs no command for sure. */
  formOf(callee: ts.Expression): CommandForm | undefined {
    const value = this.valueOf(callee);
    return value === "module" ? undefined : value;
  }

  private valueOf(expression: ts.Expression): CommandValue | undefined {
    const node = unwrapped(expression).value;
    if (ts.isIdentifier(node)) {
      return this.ofName(node);
    }
    if (ts.isPropertyAccessExpression(node)) {
      return memberOf(this.valueOf(node.expression), node.name.text);
    }
    return ts.isCallExpression(node) ? this.ofCall(node) : undefined;
  }

  /** `require("child_process")` or `promisify(exec)`. */
  private ofCall({ expression, arguments: values }: ts.CallExpression): CommandValue | undefined {
    const [first] = values;
    if (isNamed(expression, REQUIRE)) {
      return moduleOf(first);
    }
    const callee = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
    return first !== undefined && isNamed(callee, PROMISIFY) ? this.valueOf(first) : undefined;
  }

  private ofName(name: ts.Identifier): CommandValue | undefined {
    const [declaration, ...others] = this.checker.getSymbolAtLocation(name)?.declarations ?? [];
    // Another value of the name may be any function.
    if (others.length > 0 || this.results.isAssigned(name.text)) {
      return undefined;
    }
    if (declaration !== undefined && !this.known.has(declaration)) {
      this.known.set(declaration, undefined);
      this.known.set(declaration, this.ofDeclaration(declaration));
    }
    return declaration === undefined ? undefined : this.known.get(declaration);
  }

  private ofDeclaration(declaration: ts.Declaration): CommandValue | undefined {
    if (ts.isImportSpecifier(declaration)) {
      const imported = (declaration.propertyName ?? declaration.name).text;
      return memberOf(importedModule(declaration), imported);
    }
    if (ts.isImportClause(declaration) || ts.isNamespaceImport(declaration)) {
      return importedModule(declaration);
    }
    if (ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined) {
      return this.valueOf(declaration.initializer);
    }
    return ts.isBindingElement(declaration) ? this.ofElement(declaration) : undefined;
  }

  /** `const { execSync: run } = require("child_process")`. */
  private ofElement({ name, propertyName, parent }: ts.BindingElement): CommandValue | undefined {
    const key = propertyName ?? name;
    const declaration = parent.parent;
    const source = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    return source !== undefined && ts.isIdentifier(key)
      ? memberOf(this.valueOf(source), key.text)
      : undefined;
  }
}

/** The module of the statement that imports a name, if it runs commands. */
const importedModule = (node: ts.Node): CommandValue | undefined =>
  moduleOf(ts.findAncestor(node, ts.isImportDeclaration)?.moduleSpecifier);
