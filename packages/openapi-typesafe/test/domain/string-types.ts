import ts from "typescript";

/**
 * Whether a type can hold text that is read around the count of `ScannedText` (ADR-033): a
 * string, a `String` object, a type parameter whose constraint is one, or a type that holds one
 * (`string[]` from `split`, `[string, unknown][]` from `Object.entries`, `Map<number, string>`).
 */

const STRING_FLAGS =
  ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping;
/** The global interface of a boxed string (`new String(text)`, a value typed `String`). */
const STRING_OBJECT = "String";
/**
 * How deep the check looks into the type arguments of a type: deep enough for an entry list
 * (`[string, unknown][]`) in a map or a promise, and a stop for recursive types.
 */
const TYPE_ARGUMENT_DEPTH = 4;

/** The types a type is made of: the parts of a union or an intersection, or itself. */
function partsOf(type: ts.Type): readonly ts.Type[] {
  return type.isUnionOrIntersection() ? type.types : [type];
}

/** The type arguments of a generic type (`string` of `Array<string>`), or none. */
function typeArgumentsOf(checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] {
  const isObject = (type.flags & ts.TypeFlags.Object) !== 0;
  const isReference =
    isObject && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
  const references = isReference ? checker.getTypeArguments(type as ts.TypeReference) : [];
  return [...references, ...(type.aliasTypeArguments ?? [])];
}

/** Whether `type` is text, or holds text `depth` type arguments deep or less. */
export function isStringLike(checker: ts.TypeChecker, type: ts.Type, depth = 0): boolean {
  return partsOf(type).some((part) => {
    if ((part.flags & STRING_FLAGS) !== 0 || part.getSymbol()?.getName() === STRING_OBJECT) {
      return true;
    }
    const constraint = part.isTypeParameter() ? checker.getBaseConstraintOfType(part) : undefined;
    if (constraint !== undefined && constraint !== part) {
      return isStringLike(checker, constraint, depth);
    }
    return (
      depth < TYPE_ARGUMENT_DEPTH &&
      typeArgumentsOf(checker, part).some((argument) => isStringLike(checker, argument, depth + 1))
    );
  });
}
