import type {
  IrDeclaration,
  IrMember,
  IrPropertyName,
  IrType,
  IrUnionType,
} from "../../../domain/ir/nodes.js";

/**
 * The final types of a run read as TypeScript reads a place in them: `components["schemas"]
 * ["Cat"]["mode"]` is the type of each part that the types at `Cat` intersect, at `mode`. A part
 * written as `components["schemas"]["Pet"]` is another place, read by the caller when it needs it;
 * a part that cannot be read (raw text with names in it) is opaque.
 */

/** What a step finds: a type, another place (its segments), or a part that cannot be read. */
export type Found =
  | { readonly kind: "type"; readonly type: IrType }
  | { readonly kind: "place"; readonly segments: readonly string[] }
  | { readonly kind: "opaque" };

const OPAQUE: Found = { kind: "opaque" };

/** Union keywords whose variant is a segment of a generated-type path (`Pet/oneOf/1`). */
const VARIANT_KEYWORDS: ReadonlySet<string> = new Set(["anyOf", "oneOf"]);
const INDEX_RE = /^\d+$/;

/** How often a named type may lead to another before the read stops: aliases of aliases. */
const MAX_ALIAS_DEPTH = 16;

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

/** String literals and comments, which name no type. */
const UNNAMING_TEXT_RE =
  /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
/** A member key of an object type (`{ mode?: ...`, `[key: string]`), which names no type. */
const MEMBER_KEY_RE = /([{;,[]\s*)(?:readonly\s+)?[A-Za-z_$][\w$]*\s*\??\s*:/g;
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

/** The segments of `components["schemas"]["Pet"]`; null for an access the read cannot follow. */
function accessSegments(type: IrType): string[] | null {
  if (type.kind === "reference") {
    return type.typeArguments.length === 0 ? [type.name] : null;
  }
  if (type.kind !== "indexedAccess") {
    return null;
  }
  const { index } = type;
  const key = index.kind === "stringLiteral" ? index.value : null;
  const object = key === null ? null : accessSegments(type.object);
  return object === null || key === null ? null : [...object, key];
}

/** Whether `target` is the node or in it, by identity. */
export function holdsNode(node: unknown, target: object): boolean {
  if (node === target) {
    return true;
  }
  if (typeof node !== "object" || node === null) {
    return false;
  }
  return Object.entries(node).some(([key, child]) => key !== "origin" && holdsNode(child, target));
}

/** The declarations of a run's final types, read by name (`Found`). */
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

  /**
   * What the types hold at `segments` from a root declaration (`components`, `paths`). At a union
   * keyword's variant, a union that holds `within` keeps only the members that hold it.
   */
  foundAt(segments: readonly string[], within?: object): Found[] {
    const [root, ...rest] = segments;
    let found = root === undefined ? [OPAQUE] : this.namedFound(root, 0);
    for (let index = 0; index < rest.length; index += 1) {
      const segment = rest[index] as string;
      const isVariant = VARIANT_KEYWORDS.has(segment) && INDEX_RE.test(rest[index + 1] ?? "");
      if (isVariant) {
        found = found.map((item) => variantOf(item, within));
        index += 1;
      } else {
        found = found.flatMap((item) => this.stepped(item, segment));
      }
    }
    return found;
  }

  /** The type a declaration names, as a step reads it; opaque where it cannot be read. */
  private namedFound(name: string, depth: number): Found[] {
    const declaration = this.declarations.get(name);
    if (declaration?.kind === "interface") {
      return [{ kind: "type", type: { kind: "object", members: declaration.members } }];
    }
    if (declaration?.kind === "typeAlias" && depth < MAX_ALIAS_DEPTH) {
      return [{ kind: "type", type: declaration.type }];
    }
    // An enum has no member to step into; anything else is not read.
    return declaration?.kind === "enum" ? [] : [OPAQUE];
  }

  private stepped(item: Found, segment: string): Found[] {
    if (item.kind === "place") {
      return [{ kind: "place", segments: [...item.segments, segment] }];
    }
    return item.kind === "opaque" ? [OPAQUE] : this.membersAt(item.type, segment, 0);
  }

  /** The types a type holds at a member name, as TypeScript reads `T["name"]`. */
  private membersAt(type: IrType, name: string, depth: number): Found[] {
    switch (type.kind) {
      case "object":
        return membersNamed(type.members, name);
      case "union":
      case "intersection":
        return type.types.flatMap((part) => this.membersAt(part, name, depth));
      case "readonly":
        return this.membersAt(type.type, name, depth);
      case "array":
        return this.membersAt(type.element, name, depth);
      case "tuple":
        return type.elements.flatMap((element) => this.membersAt(element.type, name, depth));
      case "reference":
        return this.referenceMembersAt(type, name, depth);
      case "indexedAccess":
        return placeOf(type, name);
      case "raw":
        return namesInText(type.text).length === 0 ? [] : [OPAQUE];
      default:
        return [];
    }
  }

  private referenceMembersAt(
    type: IrType & { kind: "reference" },
    name: string,
    depth: number,
  ): Found[] {
    if (type.typeArguments.length > 0) {
      // A generic wrapper (`Readonly<T>`, `Omit<T, K>`) has the members of what it wraps.
      return type.typeArguments.flatMap((argument) => this.membersAt(argument, name, depth));
    }
    return this.namedFound(type.name, depth).flatMap((item) =>
      item.kind === "type" ? this.membersAt(item.type, name, depth + 1) : [item],
    );
  }
}

function membersNamed(members: readonly IrMember[], name: string): Found[] {
  const named = members.filter(
    (member) => member.kind === "property" && propertyNameText(member.name) === name,
  );
  // A record's values hold every name the object does not list.
  const holders = named.length > 0 ? named : members.filter((member) => member.kind !== "property");
  return holders.map((member) => ({ kind: "type", type: member.type }));
}

function placeOf(type: IrType, name: string): Found[] {
  const segments = accessSegments(type);
  return segments === null ? [OPAQUE] : [{ kind: "place", segments: [...segments, name] }];
}

/**
 * A union keyword's variant at a place: a union that holds `within` keeps the members that hold
 * it; anything else intersects every variant, so it stays.
 */
function variantOf(item: Found, within: object | undefined): Found {
  if (item.kind !== "type" || item.type.kind !== "union" || within === undefined) {
    return item;
  }
  const union: IrUnionType = item.type;
  const members = union.types.filter((member) => holdsNode(member, within));
  return members.length === 0 ? item : { kind: "type", type: { kind: "union", types: members } };
}

/** The place an access reads (`components["schemas"]["Pet"]`); null where it cannot be read. */
export function accessPlace(type: IrType): readonly string[] | null {
  return accessSegments(type);
}
