import type {
  IrDeclaration,
  IrMember,
  IrPropertyName,
  IrReferenceType,
  IrTupleElement,
  IrType,
} from "../../../domain/ir/nodes.js";

/**
 * The final types of a run read as TypeScript reads a place in them: `components["schemas"]
 * ["Cat"]["mode"]` is the type of each part that the types at `Cat` intersect, at `mode`. A part
 * written as `components["schemas"]["Pet"]` is another place, read by the caller when it needs it;
 * a part that cannot be read (raw text with names in it) is opaque.
 */

/**
 * One step into a type: a property by name, the value of an index signature (a record), the
 * element of an array, or one element of a tuple.
 */
export type PlaceStep =
  | { readonly kind: "member"; readonly name: string }
  | { readonly kind: "index" }
  | { readonly kind: "element" }
  | { readonly kind: "tupleElement"; readonly index: number };

/**
 * What a step finds: a type, another place (its steps from a declaration), an unread part, or
 * what each variant of a union finds (`variants`): a value of the union is a value of one of them.
 * A list of founds is what the parts of an intersection find: a value is a value of each.
 */
export type Found =
  | { readonly kind: "type"; readonly type: IrType }
  | { readonly kind: "place"; readonly steps: readonly PlaceStep[] }
  | { readonly kind: "variants"; readonly items: readonly (readonly Found[])[] }
  | { readonly kind: "opaque" };

const OPAQUE: Found = { kind: "opaque" };
const INDEX_STEP: PlaceStep = { kind: "index" };
const ELEMENT_STEP: PlaceStep = { kind: "element" };

/** How often a named type may lead to another before the read stops: aliases of aliases. */
const MAX_ALIAS_DEPTH = 16;

/** The generic type whose second argument is the value at every key (`Record<string, V>`). */
const RECORD_NAME = "Record";
const RECORD_VALUE_INDEX = 1;

/** TypeScript keywords that a raw type may hold without naming another type. */
const TYPE_KEYWORDS: ReadonlySet<string> = new Set([
  "any",
  "bigint",
  "boolean",
  "false",
  "never",
  "null",
  "number",
  "object",
  "readonly",
  "string",
  "symbol",
  "true",
  "undefined",
  "unknown",
  "void",
]);

/**
 * String literals and comments, which name no type. One left open runs to the end of the text:
 * a search for its end from each of many openings would take the square of the text's length.
 */
const UNNAMING_TEXT_RE =
  /"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*/g;
/**
 * A member key of an object type (`{ mode?: ...`, `[key: string]`), which names no type. The
 * spaces around `?` are one run each side, so a long run of spaces is not split two ways.
 */
const MEMBER_KEY_RE = /([{;,[]\s*)(?:readonly\s+)?[A-Za-z_$][\w$]*\s*(?:\?\s*)?:/g;
const IDENTIFIER_RE = /[A-Za-z_$][\w$]*/g;

/**
 * The names a raw type text uses that are no TypeScript keyword: literals, comments and member
 * keys hold none.
 */
export function namesInText(text: string): string[] {
  const code = text.replace(UNNAMING_TEXT_RE, "").replace(MEMBER_KEY_RE, "$1");
  return (code.match(IDENTIFIER_RE) ?? []).filter((name) => !TYPE_KEYWORDS.has(name));
}

function propertyNameText(name: IrPropertyName): string {
  return name.kind === "string" ? name.value : name.text;
}

/**
 * The step an index of an indexed access takes: a string key, `string` (a record value), or
 * `number` (an array or tuple element, as `X[number]` reads an `items` schema).
 */
function indexStep(index: IrType): PlaceStep | null {
  if (index.kind === "stringLiteral") {
    return { kind: "member", name: index.value };
  }
  if (index.kind !== "keyword") {
    return null;
  }
  if (index.keyword === "number") {
    return ELEMENT_STEP;
  }
  return index.keyword === "string" ? INDEX_STEP : null;
}

/**
 * The steps of a type that names a place (`components["schemas"]["Pet"]`): a declaration and
 * the keys after it. A generic type of a place (`NonNullable<T>`, as a `$ref` into an optional
 * property prints) has the place's members, as `referenceMembersAt` reads them. Null for any
 * other type (`Record<string, V>` names no place: its first argument is a key type).
 */
export function accessPlace(type: IrType): readonly PlaceStep[] | null {
  if (type.kind === "reference") {
    const [argument] = type.typeArguments;
    return argument === undefined ? [{ kind: "member", name: type.name }] : accessPlace(argument);
  }
  if (type.kind !== "indexedAccess") {
    return null;
  }
  const step = indexStep(type.index);
  const object = step === null ? null : accessPlace(type.object);
  return object === null || step === null ? null : [...object, step];
}

/** The members a step reads in an object type: a named property, else the index signatures. */
function membersNamed(members: readonly IrMember[], step: PlaceStep): Found[] {
  const signatures = members.filter((member) => member.kind !== "property");
  if (step.kind === "index") {
    return signatures.map((member) => ({ kind: "type", type: member.type }));
  }
  if (step.kind !== "member") {
    return [];
  }
  const named = members.filter(
    (member) => member.kind === "property" && propertyNameText(member.name) === step.name,
  );
  return (named.length > 0 ? named : signatures).map((member) => ({
    kind: "type",
    type: member.type,
  }));
}

/** The type of one element of a tuple: a rest element (`...T[]`) holds `T`. */
function elementType(element: IrTupleElement): IrType {
  return element.isRest && element.type.kind === "array" ? element.type.element : element.type;
}

/** The elements a step reads in a tuple: all of them, or the one at its index (or the rest). */
function tupleElements(type: IrType & { kind: "tuple" }, step: PlaceStep): IrType[] {
  if (step.kind === "element") {
    return type.elements.map(elementType);
  }
  if (step.kind !== "tupleElement") {
    return [];
  }
  const element = type.elements[step.index] ?? type.elements.find((item) => item.isRest);
  return element === undefined ? [] : [elementType(element)];
}

/** The types a run declares by name, read step by step. */
export class PrintedTypes {
  private readonly declarations = new Map<string, IrDeclaration>();

  constructor(declarations: readonly IrDeclaration[]) {
    for (const declaration of declarations) {
      if ("name" in declaration && declaration.name !== undefined) {
        this.declarations.set(declaration.name, declaration);
      }
    }
  }

  declaration(name: string): IrDeclaration | undefined {
    return this.declarations.get(name);
  }

  /** What the types at a place are: its first step names a declaration. */
  foundAt(steps: readonly PlaceStep[]): Found[] {
    const [root, ...rest] = steps;
    const start = root?.kind === "member" ? this.namedFound(root.name, 0) : [OPAQUE];
    return rest.reduce<Found[]>(
      (found, step) => found.flatMap((item) => this.stepped(item, step)),
      start,
    );
  }

  /** What one step into a found part finds. */
  stepped(item: Found, step: PlaceStep): Found[] {
    switch (item.kind) {
      case "place":
        return [{ kind: "place", steps: [...item.steps, step] }];
      case "variants": {
        const items = item.items.map((found) => found.flatMap((part) => this.stepped(part, step)));
        return [{ kind: "variants", items }];
      }
      case "opaque":
        return [OPAQUE];
      default:
        return this.membersAt(item.type, step, 0);
    }
  }

  private namedFound(name: string, depth: number): Found[] {
    const declaration = this.declarations.get(name);
    if (declaration?.kind === "interface") {
      return [{ kind: "type", type: { kind: "object", members: declaration.members } }];
    }
    if (declaration?.kind === "typeAlias" && depth < MAX_ALIAS_DEPTH) {
      return [{ kind: "type", type: declaration.type }];
    }
    // An enum has no members to step into; anything else is not read.
    return declaration?.kind === "enum" ? [] : [OPAQUE];
  }

  private membersAt(type: IrType, step: PlaceStep, depth: number): Found[] {
    switch (type.kind) {
      case "object":
        return membersNamed(type.members, step);
      case "union":
        return [
          { kind: "variants", items: type.types.map((part) => this.membersAt(part, step, depth)) },
        ];
      case "intersection":
        return type.types.flatMap((part) => this.membersAt(part, step, depth));
      case "readonly":
        return this.membersAt(type.type, step, depth);
      case "array":
        return step.kind === "element" || step.kind === "tupleElement"
          ? [{ kind: "type", type: type.element }]
          : [];
      case "tuple":
        return tupleElements(type, step).map((element) => ({ kind: "type", type: element }));
      case "reference":
        return this.referenceMembersAt(type, step, depth);
      case "indexedAccess": {
        const place = accessPlace(type);
        return place === null ? [OPAQUE] : [{ kind: "place", steps: [...place, step] }];
      }
      case "raw":
        // A text that names no other type is read as a whole: no name of an enum is in it.
        return namesInText(type.text).length === 0 ? [{ kind: "type", type }] : [OPAQUE];
      default:
        // Keywords and literals have no part at the step.
        return [];
    }
  }

  private referenceMembersAt(type: IrReferenceType, step: PlaceStep, depth: number): Found[] {
    const value = type.typeArguments[RECORD_VALUE_INDEX];
    if (type.name === RECORD_NAME && value !== undefined) {
      return step.kind === "member" || step.kind === "index" ? [{ kind: "type", type: value }] : [];
    }
    if (type.typeArguments.length > 0) {
      // A generic type of a part (`Readonly<T>`, `Omit<T, K>`) has the part's members.
      return type.typeArguments.flatMap((argument) => this.membersAt(argument, step, depth));
    }
    return this.namedFound(type.name, depth).flatMap((item) =>
      item.kind === "type" ? this.membersAt(item.type, step, depth + 1) : [item],
    );
  }
}

export { ELEMENT_STEP, INDEX_STEP };
