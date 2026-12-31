import type { IrDeclaration, IrType } from "../../../domain/ir/nodes.js";

/** The declared types of a document by name, as the evaluator looks them up. */
export interface DeclaredTypes {
  get(name: string): IrType | undefined;
}

/** The interfaces and type aliases of the declarations, by name. */
export function declaredTypesOf(declarations: readonly IrDeclaration[]): DeclaredTypes {
  const declared = new Map<string, IrType>();
  for (const declaration of declarations) {
    if (declaration.kind === "interface") {
      declared.set(declaration.name, { kind: "object", members: declaration.members });
    } else if (declaration.kind === "typeAlias") {
      declared.set(declaration.name, declaration.type);
    }
  }
  return declared;
}
