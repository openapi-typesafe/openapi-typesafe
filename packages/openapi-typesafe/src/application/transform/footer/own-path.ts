import type { IrDeclaration, IrMember, IrType } from "../../../domain/ir/nodes.js";
import { propertyKey } from "./evaluation.js";

/**
 * The types of one path alone. With `--path-params-as-types` a URL reads each template it matches,
 * so `paths["/pets/{kind}/toys"]` is also the path item of `/pets/{id}` (ADR-028): what the
 * document says about the path is its own member of `paths`.
 */

/** The keys of each templated path's members of `paths`, by the text that indexes it. */
export type TemplatedPathKeys = ReadonlyMap<string, ReadonlySet<string>>;

const PATHS_TYPE_NAME = "paths";

/** The text of the first index of a location: `/pets/{id}` in `paths["/pets/{id}"]["get"]`. */
function firstIndexText(location: IrType): string | undefined {
  if (location.kind !== "indexedAccess") {
    return undefined;
  }
  if (location.object.kind === "indexedAccess") {
    return firstIndexText(location.object);
  }
  const { index } = location;
  if (index.kind === "raw") {
    return index.text;
  }
  return index.kind === "stringLiteral" ? index.value : undefined;
}

/** The members of an object type, or of the parts of an intersection of them. */
function membersOf(type: IrType): readonly IrMember[] {
  if (type.kind === "intersection") {
    return type.types.flatMap(membersOf);
  }
  return type.kind === "object" ? type.members : [];
}

function memberText(member: IrMember): string | undefined {
  if (member.kind === "property") {
    return propertyKey(member.name);
  }
  return member.parameterType.kind === "raw" ? member.parameterType.text : undefined;
}

/**
 * The declarations with only the members of the path that the location is in; null for a location
 * in no templated path. A location in a component has a name that starts with no slash, so it is
 * no URL of a path.
 */
export function ownPathDeclarations(
  declarations: readonly IrDeclaration[],
  location: IrType,
  pathKeys: TemplatedPathKeys,
): IrDeclaration[] | null {
  const keys = pathKeys.get(firstIndexText(location) ?? "");
  if (keys === undefined) {
    return null;
  }
  return declarations.map((declaration) => {
    const isPaths = declaration.kind === "interface" || declaration.kind === "typeAlias";
    if (!isPaths || declaration.name !== PATHS_TYPE_NAME) {
      return declaration;
    }
    const members =
      declaration.kind === "interface" ? declaration.members : membersOf(declaration.type);
    const own = members.filter((member) => keys.has(memberText(member) ?? ""));
    return { ...declaration, kind: "interface", members: own };
  });
}
