import ts from "typescript";

/** Where one exported enum declaration sits in a generated file, and its printed text. */
export interface EnumDeclaration {
  readonly printed: string;
  readonly start: number;
  readonly end: number;
  /**
   * Whether the declaration has the `export` keyword; false when the file exports it by a list
   * (`enum S {}` and `export { S };`), whose own export then still applies to the import.
   */
  readonly isExportedInPlace: boolean;
}

/**
 * Exported enums of a file by name. A name that must keep its own declaration maps to null: one
 * declared more than once (TypeScript merges such enums, so the declaration a type means is not one
 * span of text), or one with a member that is not a literal (`B = A.x`), whose value the same text
 * does not fix.
 */
export type EnumDeclarations = ReadonlyMap<string, EnumDeclaration | null>;

function isLiteralValue(expression: ts.Expression): boolean {
  if (ts.isPrefixUnaryExpression(expression)) {
    return expression.operator === ts.SyntaxKind.MinusToken && isLiteralValue(expression.operand);
  }
  return (
    ts.isStringLiteral(expression) ||
    ts.isNumericLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  );
}

/** Whether every member value is a literal or implicit (the next number), so text fixes values. */
function hasLiteralMembers(statement: ts.EnumDeclaration): boolean {
  return statement.members.every(
    (member) => member.initializer === undefined || isLiteralValue(member.initializer),
  );
}

/** Records an exported enum declaration of `sourceFile` in `enums`. */
export function addEnumDeclaration(
  enums: Map<string, EnumDeclaration | null>,
  statement: ts.EnumDeclaration,
  sourceFile: ts.SourceFile,
  printed: string,
): void {
  const name = statement.name.text;
  const declaration = {
    printed,
    start: statement.getStart(sourceFile),
    end: statement.end,
    isExportedInPlace: (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    ),
  };
  const isAliasable = !enums.has(name) && hasLiteralMembers(statement);
  enums.set(name, isAliasable ? declaration : null);
}

/**
 * The candidate text with every enum that is declared once in both files with the same printed
 * text replaced by the golden enum, imported under the same name.
 *
 * TypeScript enums are nominal: an enum of the golden file is never identical to the enum of the
 * candidate file, even when both declarations are the same text. Without this, every type that
 * refers to an enum (`components`, `paths`, ...) counts as changed whenever the two files differ
 * anywhere else, in every `--enum` case. The enum declarations themselves are compared by text, so
 * pointing the candidate at the golden enum loses nothing: an enum whose text differs keeps its own
 * declaration and stays different.
 */
export function aliasSharedEnums(
  candidateText: string,
  candidateEnums: EnumDeclarations,
  goldenEnums: EnumDeclarations,
  goldenPath: string,
): string {
  const shared = [...candidateEnums]
    .flatMap(([name, declaration]) => {
      const golden = goldenEnums.get(name);
      const isShared = declaration !== null && golden?.printed === declaration.printed;
      return isShared ? [{ name, ...declaration }] : [];
    })
    .sort((left, right) => left.start - right.start);
  const specifier = JSON.stringify(goldenPath);
  // Pieces joined once: slicing the whole text per enum is quadratic on a 50 MB file.
  const pieces: string[] = [];
  let copiedUpTo = 0;
  for (const { name, start, end, isExportedInPlace } of shared) {
    pieces.push(candidateText.slice(copiedUpTo, start));
    const ownExport = isExportedInPlace ? ` export { ${name} };` : "";
    pieces.push(`import { ${name} } from ${specifier};${ownExport}`);
    copiedUpTo = end;
  }
  pieces.push(candidateText.slice(copiedUpTo));
  return pieces.join("");
}
