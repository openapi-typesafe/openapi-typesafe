import path from "node:path";
import ts from "typescript";
import { DOMAIN_DIRECTORY, domainFile, domainProgram } from "./guard-program.js";
import { ruleModuleViolations } from "./rule-module-guard.js";
import { isStringLike } from "./string-types.js";

export { DOMAIN_DIRECTORY };

/**
 * A check, by the type checker, that the modules which read free text for URL secrets read it
 * only through `ScannedText`, so its count is all they read (ADR-033). In those modules:
 * - no expression has the type `string` (a string literal or a constant of one is no read of the
 *   text), `any`, `unknown` or an array of URL starts, so no string method, index, spread,
 *   `for…of` or template can read the text around the count;
 * - a pattern or a set of characters is a constant of url-patterns.ts, passed on as it is: no
 *   regular expression literal, no `RegExp`, `String`, `Reflect` or `Function`, no member of a
 *   pattern (`test`, `exec`, `Symbol.match`) or of a set (`firstIn`), and no `call`, `apply`,
 *   `bind` or `prototype`;
 * - no new `ScannedText` or `ScannedList` starts a count of its own, and no new
 *   `CharacterClass` reads around its search;
 * - `holds` takes a rule of url-syntax.ts, which never sees the whole text.
 * The one place a plain string is taken is the public entry, `redactUrlSecrets`.
 */

/** The modules that read free text for URL secrets. */
export const READING_MODULES: readonly string[] = [
  "free-text-urls.ts",
  "url-secret-backstop.ts",
  "url-starts.ts",
  "hidden-ranges.ts",
  "text-search.ts",
];

const PATTERNS_MODULE = "url-patterns.ts";
const RULE_MODULE = "url-syntax.ts";
const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set(["RegExp", "String", "Reflect", "Function"]);
const FORBIDDEN_MEMBERS: ReadonlySet<string> = new Set(["call", "apply", "bind", "prototype"]);
/** Classes that the reading modules never make: a count of their own, or a set of characters. */
const MADE_ELSEWHERE: ReadonlySet<string> = new Set([
  "ScannedText",
  "ScannedList",
  "CharacterClass",
]);
/** What a search is made with: a constant of url-patterns.ts, whose members are never read. */
const PATTERN_TYPES: ReadonlySet<string> = new Set(["RegExp", "CharacterClass"]);
const UNKNOWN_FLAGS = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
/** The modules a reading module may import from: each is checked, by one rule or the other. */
const IMPORTABLE: ReadonlySet<string> = new Set([
  ...READING_MODULES,
  PATTERNS_MODULE,
  RULE_MODULE,
  "scanned-text.ts",
]);
const RELATIVE_PREFIX = "./";
const SCRIPT_EXTENSION = /\.js$/;
const SOURCE_EXTENSION = ".ts";
const ENTRY_NAME = "redactUrlSecrets";
const ENTRY_BODY = "{ return redactedText(message, urlSecretRanges); }";
const WHITESPACE = /\s+/g;

/**
 * The violations in each of `names` (in src/domain), with `extraFiles` added to the program:
 * url-syntax.ts, and each file of `ruleFiles`, is checked as a rule module, the others as
 * reading modules.
 */
export function readingViolations(
  names: readonly string[],
  extraFiles: ReadonlyMap<string, string> = new Map(),
  ruleFiles: ReadonlySet<string> = new Set(),
): Map<string, string[]> {
  const program = domainProgram(READING_MODULES, extraFiles);
  const checker = program.getTypeChecker();
  const violations = new Map<string, string[]>();
  for (const name of names) {
    const file = domainFile(program, name);
    const isRuleModule = name === RULE_MODULE || ruleFiles.has(name);
    const found = isRuleModule
      ? ruleModuleViolations(file, checker)
      : new ModuleCheck(file, checker).violations();
    violations.set(name, found);
  }
  return violations;
}

/** Whether `node` is the name a declaration gives, not a use of a value. */
function isDeclaredName(node: ts.Identifier): boolean {
  const parent = node.parent;
  const named = parent as ts.Node & { readonly name?: ts.Node };
  if (named.name === node && !ts.isShorthandPropertyAssignment(parent)) {
    return true;
  }
  return ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent);
}

/** Whether `node` is an expression whose type the check reads. */
function isCheckedExpression(node: ts.Node): boolean {
  if (ts.isIdentifier(node)) {
    return !isDeclaredName(node);
  }
  return (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node) ||
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTemplateExpression(node) ||
    ts.isBinaryExpression(node) ||
    ts.isConditionalExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isParenthesizedExpression(node)
  );
}

/** The check of one module. */
class ModuleCheck {
  readonly #file: ts.SourceFile;
  readonly #checker: ts.TypeChecker;
  readonly #found: string[] = [];

  constructor(file: ts.SourceFile, checker: ts.TypeChecker) {
    this.#file = file;
    this.#checker = checker;
  }

  violations(): string[] {
    this.#visit(this.#file);
    return this.#found;
  }

  #visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) {
      this.#checkImport(node);
      return;
    }
    if (ts.isTypeNode(node) || this.#isEntryBody(node)) {
      return;
    }
    this.#checkSyntax(node);
    if (isCheckedExpression(node)) {
      this.#checkType(node);
    }
    ts.forEachChild(node, (child) => this.#visit(child));
  }

  /**
   * The body of the public entry, which takes the message as a string, as long as it only hands
   * it on. Its parameters are checked as any other code, so a default value reads nothing.
   */
  #isEntryBody(node: ts.Node): boolean {
    const entry = node.parent;
    if (!ts.isBlock(node) || !ts.isFunctionDeclaration(entry) || entry.name?.text !== ENTRY_NAME) {
      return false;
    }
    return node.getText(this.#file).replace(WHITESPACE, " ") === ENTRY_BODY;
  }

  /** A module imports only modules that a check sees (see `IMPORTABLE`). */
  #checkImport(node: ts.ImportDeclaration): void {
    const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
    const name = path.basename(specifier).replace(SCRIPT_EXTENSION, SOURCE_EXTENSION);
    if (!(specifier.startsWith(RELATIVE_PREFIX) && IMPORTABLE.has(name))) {
      this.#report(node, "an import of a module that no check sees");
    }
  }

  #checkSyntax(node: ts.Node): void {
    if (ts.isRegularExpressionLiteral(node)) {
      this.#report(node, "a regular expression literal");
    } else if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
      this.#report(node, `the global ${node.text}`);
    } else if (ts.isPropertyAccessExpression(node) && FORBIDDEN_MEMBERS.has(node.name.text)) {
      this.#report(node, `the member ${node.name.text}`);
    } else if (ts.isNewExpression(node)) {
      this.#checkNew(node);
    } else if (ts.isCallExpression(node)) {
      this.#checkHolds(node);
      this.#checkRuleCall(node);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      if (this.#isPatternType(this.#checker.getTypeAtLocation(node.expression))) {
        this.#report(node, "a member of a pattern");
      }
    }
  }

  #checkNew(node: ts.NewExpression): void {
    if (MADE_ELSEWHERE.has(this.#nameOf(this.#checker.getTypeAtLocation(node)))) {
      this.#report(node, "a new counted text, list or set of characters");
    }
  }

  /** `holds` takes a rule of url-syntax.ts, named as it is. */
  #checkHolds(node: ts.CallExpression): void {
    const callee = node.expression;
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "holds") {
      return;
    }
    const rule = node.arguments[0];
    const module = rule === undefined ? undefined : this.#moduleOf(rule);
    if (module !== RULE_MODULE) {
      this.#report(node, "holds with a rule from outside url-syntax.ts");
    }
  }

  /** A rule of url-syntax.ts is only handed to `holds`, which counts what it reads. */
  #checkRuleCall(node: ts.CallExpression): void {
    if (this.#moduleOf(node.expression) === RULE_MODULE) {
      this.#report(node, "a rule of url-syntax.ts called outside holds");
    }
  }

  #checkType(node: ts.Node): void {
    const type = this.#checker.getTypeAtLocation(node);
    if (type.flags & UNKNOWN_FLAGS) {
      this.#report(node, "an expression of an unknown type");
    } else if (isStringLike(this.#checker, type)) {
      this.#report(node, "an expression that holds text");
    } else if (this.#isStartArray(type)) {
      this.#report(node, "an array of URL starts");
    } else if (this.#isPatternType(type) && !this.#isPassedPattern(node)) {
      this.#report(node, "a pattern that is no constant of url-patterns.ts");
    }
  }

  #isStartArray(type: ts.Type): boolean {
    if (!(this.#checker.isArrayType(type) || this.#checker.isTupleType(type))) {
      return false;
    }
    const elements = this.#checker.getTypeArguments(type as ts.TypeReference);
    return elements.some((element) => this.#nameOf(element) === "UrlStart");
  }

  /**
   * A pattern is a constant of url-patterns.ts, or a parameter or a field that one is passed to:
   * its arguments are checked where they are passed, and an assignment by its parts.
   */
  #isPassedPattern(node: ts.Node): boolean {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      return true;
    }
    if (!(ts.isIdentifier(node) || ts.isPropertyAccessExpression(node))) {
      return false;
    }
    const declaration = this.#declarationOf(node);
    if (declaration === undefined) {
      return false;
    }
    return (
      ts.isParameter(declaration) ||
      ts.isPropertyDeclaration(declaration) ||
      path.basename(declaration.getSourceFile().fileName) === PATTERNS_MODULE
    );
  }

  #declarationOf(node: ts.Node): ts.Declaration | undefined {
    let symbol = this.#checker.getSymbolAtLocation(node);
    if (symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = this.#checker.getAliasedSymbol(symbol);
    }
    return symbol?.declarations?.[0];
  }

  /** The base name of the module that declares what `node` names, if it names a declaration. */
  #moduleOf(node: ts.Node): string | undefined {
    const declaration = ts.isIdentifier(node) ? this.#declarationOf(node) : undefined;
    return declaration === undefined
      ? undefined
      : path.basename(declaration.getSourceFile().fileName);
  }

  /** Whether `type` is a pattern or a set of characters, not their class itself. */
  #isPatternType(type: ts.Type): boolean {
    return PATTERN_TYPES.has(this.#nameOf(type)) && type.getConstructSignatures().length === 0;
  }

  #nameOf(type: ts.Type): string {
    return (type.aliasSymbol ?? type.getSymbol())?.getName() ?? "";
  }

  #report(node: ts.Node, what: string): void {
    const { line } = this.#file.getLineAndCharacterOfPosition(node.getStart(this.#file));
    this.#found.push(`${line + 1}: ${what}: ${node.getText(this.#file)}`);
  }
}
