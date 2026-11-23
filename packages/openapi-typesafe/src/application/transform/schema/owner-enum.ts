import type { IrType } from "../../../domain/ir/nodes.js";
import { FIX } from "../../../domain/output-fixes.js";
import { enumMemberType } from "../enum-member-type.js";
import { unionOf } from "../type-combinators.js";
import { enumRequest, isTsEnum } from "./enum-declaration.js";
import type { DiscriminatorEnumParent } from "./schema-context.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * The `discriminator-values` fix with `--enum`: a member's discriminator value is typed by a
 * member of the owner's enum (`PetType.Cat`), so the member is one of the owner's type (#1700).
 * One place decides it, for the schema that is typed so and for any schema an `allOf`
 * intersects with it (`base-alternatives.ts`), so both use the same form.
 */

/** The owner's enum that types some values, and the member name of each value. */
export interface OwnerEnum {
  readonly name: string;
  readonly members: ReadonlyMap<string | number, string>;
}

/**
 * The owner's enum that types `values` of the schema `key`: the enum the scan added or the
 * inherited discriminator object. Null when the fix is off, the owner's property is no TypeScript
 * enum, or it has no member of some value.
 */
export function ownerEnumOf(
  key: object,
  values: readonly unknown[],
  request: SchemaRequest,
): OwnerEnum | null {
  const { options, discriminators, footer } = request.context;
  const parent: DiscriminatorEnumParent | undefined = options.fixes.has(FIX.DISCRIMINATOR_VALUES)
    ? discriminators.enumParentOf(key)
    : undefined;
  if (parent === undefined || !isTsEnum(parent.schema, options)) {
    return null;
  }
  const reference = { ...enumRequest(parent.schema, parent.path, options), isOwnerReference: true };
  const name = footer.addEnum(reference);
  const members = footer.enumMembers(name);
  const isEveryValue =
    values.length > 0 && values.every((value) => members.has(value as string | number));
  return isEveryValue ? { name, members } : null;
}

/** The union of the members of `values` in the owner's enum (`PetType.cat | PetType.dog`). */
export function ownerMembersType(owner: OwnerEnum, values: readonly unknown[]): IrType {
  const names = values.map((value) => owner.members.get(value as string | number) as string);
  return unionOf(names.map((member) => enumMemberType(owner.name, member)));
}

/** The owner's members of `values` of the schema `key` (`ownerEnumOf`); null where none apply. */
export function ownerEnumMembersType(
  key: object,
  values: readonly unknown[],
  request: SchemaRequest,
): IrType | null {
  const owner = ownerEnumOf(key, values, request);
  return owner === null ? null : ownerMembersType(owner, values);
}
