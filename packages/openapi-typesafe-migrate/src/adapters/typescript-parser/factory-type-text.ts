import ts from "@typescript/typescript6";

import type { FileBindings } from "./file-bindings.js";

/**
 * TypeScript type text for the `ts.factory` expressions of the classic `transform` recipe
 * (`createTypeReferenceNode`, keywords, `null` and literal types, unions, intersections, arrays),
 * and for the openapi-typesafe helper constants and `tsUnion` / `tsIntersection`. Anything else
 * returns undefined, so the callback is left as it is. A name such as `DATE` is followed to the
 * module-level `const` it refers to by scope, never by spelling.
 */

/** How to read names: the file's bindings, and the constants being followed (to stop cycles). */
export interface FactoryNames {
  readonly bindings: FileBindings;
  readonly following: ReadonlySet<ts.Node>;
}

const KEYWORDS: ReadonlyMap<string, string> = new Map([
  ["AnyKeyword", "any"],
  ["BigIntKeyword", "bigint"],
  ["BooleanKeyword", "boolean"],
  ["NeverKeyword", "never"],
  ["NumberKeyword", "number"],
  ["ObjectKeyword", "object"],
  ["StringKeyword", "string"],
  ["SymbolKeyword", "symbol"],
  ["UndefinedKeyword", "undefined"],
  ["UnknownKeyword", "unknown"],
  ["VoidKeyword", "void"],
]);

const HELPER_CONSTANTS: ReadonlyMap<string, string> = new Map([
  ["BOOLEAN", "boolean"],
  ["FALSE", "false"],
  ["NEVER", "never"],
  ["NULL", "null"],
  ["NUMBER", "number"],
  ["STRING", "string"],
  ["TRUE", "true"],
  ["UNDEFINED", "undefined"],
  ["UNKNOWN", "unknown"],
]);

/** A type name the type text can hold as written: `Date`, `Foo.Bar`. */
const TYPE_NAME_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;

/** A type with a `|` or `&` at the top needs parentheses inside `[]`, and a union inside `&`. */
interface TypeText {
  readonly text: string;
  readonly operator: "|" | "&" | null;
}

const plain = (text: string): TypeText => ({ text, operator: null });

/**
 * True when `target` is the TypeScript export `member`: `factory` imported by name, or
 * `ts.factory` on the TypeScript module.
 */
function isTypescriptMember(target: ts.Expression, member: string, names: FactoryNames): boolean {
  if (ts.isIdentifier(target)) {
    const binding = names.bindings.bindingOf(target);
    return binding?.kind === "typescript-import" && binding.name === member;
  }
  return (
    ts.isPropertyAccessExpression(target) &&
    target.name.text === member &&
    ts.isIdentifier(target.expression) &&
    names.bindings.bindingOf(target.expression)?.kind === "typescript-module"
  );
}

/** `ts.factory.createX` or `factory.createX`: the factory method name, if that is the callee. */
function factoryMethod(callee: ts.Expression, names: FactoryNames): string | undefined {
  return ts.isPropertyAccessExpression(callee) &&
    isTypescriptMember(callee.expression, "factory", names)
    ? callee.name.text
    : undefined;
}

/** `ts.SyntaxKind.StringKeyword` or `SyntaxKind.StringKeyword`: the member name. */
function syntaxKindMember(expression: ts.Expression, names: FactoryNames): string | undefined {
  return ts.isPropertyAccessExpression(expression) &&
    isTypescriptMember(expression.expression, "SyntaxKind", names)
    ? expression.name.text
    : undefined;
}

function typeName(argument: ts.Expression | undefined, names: FactoryNames): string | undefined {
  if (argument === undefined) {
    return undefined;
  }
  if (ts.isStringLiteralLike(argument)) {
    return TYPE_NAME_RE.test(argument.text) ? argument.text : undefined;
  }
  if (
    ts.isCallExpression(argument) &&
    factoryMethod(argument.expression, names) === "createIdentifier"
  ) {
    return typeName(argument.arguments[0], names);
  }
  return undefined;
}

/**
 * Digits with optional `_` separators between them, as in `1_000`, of each base. They are
 * written out, not built by a function, so the regular expression check of the tests can read
 * the whole expression from the source.
 */
const DECIMAL_DIGITS = String.raw`\d(?:_?\d)*`;
const HEX_DIGITS = String.raw`[\da-fA-F](?:_?[\da-fA-F])*`;
const OCTAL_DIGITS = "[0-7](?:_?[0-7])*";
const BINARY_DIGITS = "[01](?:_?[01])*";
const DECIMAL_LITERAL =
  String.raw`(?:(?:0|[1-9](?:_?\d)*)(?:\.(?:${DECIMAL_DIGITS})?)?|\.${DECIMAL_DIGITS})` +
  `(?:[eE][+-]?${DECIMAL_DIGITS})?`;
/** A numeric literal as TypeScript writes it: decimal, hex, octal or binary. */
const NUMERIC_LITERAL_RE = new RegExp(
  `^(?:0[xX]${HEX_DIGITS}|0[oO]${OCTAL_DIGITS}|0[bB]${BINARY_DIGITS}|${DECIMAL_LITERAL})$`,
);

/**
 * The text that `createNumericLiteral(value)` prints. A string prints as given, so it is kept as
 * written (`1_000`, `1e999`) when it is a numeric literal. A number prints as JavaScript writes
 * it, and one beyond the range of a number prints `Infinity`, which is no type: that is left.
 */
function numericLiteralText(value: ts.Expression): string | undefined {
  if (ts.isNumericLiteral(value)) {
    const number = Number(value.text);
    return Number.isFinite(number) ? String(number) : undefined;
  }
  return ts.isStringLiteralLike(value) && NUMERIC_LITERAL_RE.test(value.text)
    ? value.text
    : undefined;
}

function literalText(argument: ts.Expression | undefined, names: FactoryNames): string | undefined {
  if (argument === undefined || !ts.isCallExpression(argument)) {
    return undefined;
  }
  const method = factoryMethod(argument.expression, names);
  const [value] = argument.arguments;
  switch (method) {
    case "createNull":
      return "null";
    case "createTrue":
      return "true";
    case "createFalse":
      return "false";
    case "createStringLiteral":
      return value !== undefined && ts.isStringLiteralLike(value)
        ? JSON.stringify(value.text)
        : undefined;
    case "createNumericLiteral":
      return value === undefined ? undefined : numericLiteralText(value);
    default:
      return undefined;
  }
}

function joined(
  elements: ts.Expression | undefined,
  operator: "|" | "&",
  names: FactoryNames,
): TypeText | undefined {
  if (
    elements === undefined ||
    !ts.isArrayLiteralExpression(elements) ||
    elements.elements.length === 0
  ) {
    return undefined;
  }
  const parts = elements.elements.map((element) => typeTextOf(element, names));
  if (parts.some((part) => part === undefined)) {
    return undefined;
  }
  const members = (parts as TypeText[]).map(
    (part): TypeText =>
      operator === "&" && part.operator === "|" ? plain(`(${part.text})`) : part,
  );
  // A union or intersection of one member prints that member as it is, so the member's own
  // operator decides where it needs parentheses: `(Date | null)[]`, not `Date | null[]`.
  const [only] = members;
  if (members.length === 1 && only !== undefined) {
    return only;
  }
  return { text: members.map((member) => member.text).join(` ${operator} `), operator };
}

function factoryCallText(
  call: ts.CallExpression,
  method: string,
  names: FactoryNames,
): TypeText | undefined {
  const [first, second] = call.arguments;
  switch (method) {
    case "createTypeReferenceNode": {
      const name = second === undefined ? typeName(first, names) : undefined;
      return name === undefined ? undefined : plain(name);
    }
    case "createKeywordTypeNode": {
      const keyword =
        first === undefined ? undefined : KEYWORDS.get(syntaxKindMember(first, names) ?? "");
      return keyword === undefined ? undefined : plain(keyword);
    }
    case "createLiteralTypeNode": {
      const literal = literalText(first, names);
      return literal === undefined ? undefined : plain(literal);
    }
    case "createUnionTypeNode":
      return joined(first, "|", names);
    case "createIntersectionTypeNode":
      return joined(first, "&", names);
    case "createArrayTypeNode": {
      const element = first === undefined ? undefined : typeTextOf(first, names);
      return element === undefined
        ? undefined
        : plain(element.operator ? `(${element.text})[]` : `${element.text}[]`);
    }
    default:
      return undefined;
  }
}

function helperCallText(call: ts.CallExpression, names: FactoryNames): TypeText | undefined {
  if (!ts.isIdentifier(call.expression)) {
    return undefined;
  }
  const binding = names.bindings.bindingOf(call.expression);
  const helper = binding?.kind === "helper-import" ? binding.name : undefined;
  if (helper === "tsUnion") {
    return joined(call.arguments[0], "|", names);
  }
  return helper === "tsIntersection" ? joined(call.arguments[0], "&", names) : undefined;
}

function identifierText(identifier: ts.Identifier, names: FactoryNames): TypeText | undefined {
  const declaration = names.bindings.declarationOf(identifier);
  const binding = names.bindings.bindingOf(identifier);
  if (binding?.kind === "helper-import") {
    const constant = HELPER_CONSTANTS.get(binding.name);
    return constant === undefined ? undefined : plain(constant);
  }
  if (binding?.kind !== "constant" || names.following.has(declaration as ts.Node)) {
    return undefined;
  }
  const following = new Set([...names.following, declaration as ts.Node]);
  return typeTextOf(binding.initializer, { ...names, following });
}

/** The type text of an expression that builds a type, or undefined. */
export function typeTextOf(expression: ts.Expression, names: FactoryNames): TypeText | undefined {
  if (ts.isParenthesizedExpression(expression)) {
    return typeTextOf(expression.expression, names);
  }
  if (ts.isIdentifier(expression)) {
    return identifierText(expression, names);
  }
  if (!ts.isCallExpression(expression)) {
    return undefined;
  }
  const method = factoryMethod(expression.expression, names);
  return method === undefined
    ? helperCallText(expression, names)
    : factoryCallText(expression, method, names);
}
