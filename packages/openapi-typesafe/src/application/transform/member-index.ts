import type { IrIndexSignature, IrMember, IrPropertySignature } from "../../domain/ir/nodes.js";
import { propertyKey } from "./footer/evaluation.js";
import { type RawKeyTypes, SignatureCandidates } from "./footer/signature-candidates.js";

/** The properties of one key in a members array, and the position of the first of them. */
export interface KeyedProperties {
  readonly position: number;
  readonly properties: readonly IrPropertySignature[];
}

/**
 * The members of IR object types by key, for the readers of finished declarations: the declared
 * types of `--path-params-as-types` and the `--enum-values` evaluator. They read the same object
 * types again and again (`paths["/a"]["get"]` for every path, a component for every location),
 * and a linear search of a `paths` or `components` type per read made both quadratic. The never
 * check of an intersection and its parts by key read them too: `paths` is an intersection where
 * templates cover literal paths or overlap (ADR-047).
 *
 * Each members array is indexed when it is first read. An index lives only as long as its owner
 * (one lookup, one evaluator), which is created once the declarations are complete and never
 * changes them: IR arrays are `readonly`, and the only in-place change, the `operations` members
 * the footer sink adds, ends before any reader is created.
 */
export class MemberIndex {
  private readonly properties = new WeakMap<
    readonly IrMember[],
    ReadonlyMap<string, KeyedProperties>
  >();
  private readonly repeated = new WeakMap<readonly IrMember[], readonly string[]>();
  private readonly signatures = new WeakMap<readonly IrMember[], readonly IrIndexSignature[]>();
  private readonly candidates = new WeakMap<
    readonly IrMember[],
    WeakMap<RawKeyTypes, SignatureCandidates>
  >();

  /** The first property named `key`, as `members.find` would give it. */
  property(members: readonly IrMember[], key: string): IrPropertySignature | undefined {
    return this.propertyKeys(members).get(key)?.properties[0];
  }

  /** Every property named `key`, in member order, as `members.filter` would give them. */
  propertiesNamed(members: readonly IrMember[], key: string): readonly IrPropertySignature[] {
    return this.propertyKeys(members).get(key)?.properties ?? [];
  }

  /** The properties by key, the keys in the order of their first property. */
  propertyKeys(members: readonly IrMember[]): ReadonlyMap<string, KeyedProperties> {
    let byKey = this.properties.get(members);
    if (byKey === undefined) {
      byKey = propertiesByKey(members);
      this.properties.set(members, byKey);
    }
    return byKey;
  }

  /** The keys that two or more properties have, in the order of their first property. */
  repeatedKeys(members: readonly IrMember[]): readonly string[] {
    let found = this.repeated.get(members);
    if (found === undefined) {
      const keys = [...this.propertyKeys(members)];
      found = keys.flatMap(([key, { properties }]) => (properties.length > 1 ? [key] : []));
      this.repeated.set(members, found);
    }
    return found;
  }

  /** The index signatures, in member order. */
  indexSignatures(members: readonly IrMember[]): readonly IrIndexSignature[] {
    let found = this.signatures.get(members);
    if (found === undefined) {
      found = members.filter((member): member is IrIndexSignature => {
        return member.kind === "indexSignature";
      });
      this.signatures.set(members, found);
    }
    return found;
  }

  /** The index signatures by the keys they may apply to (`SignatureCandidates`). */
  signatureCandidates(members: readonly IrMember[], keyTypes: RawKeyTypes): SignatureCandidates {
    const byKeyTypes = this.candidates.get(members) ?? new WeakMap();
    this.candidates.set(members, byKeyTypes);
    let found = byKeyTypes.get(keyTypes);
    if (found === undefined) {
      found = new SignatureCandidates(this.indexSignatures(members), keyTypes);
      byKeyTypes.set(keyTypes, found);
    }
    return found;
  }
}

function propertiesByKey(members: readonly IrMember[]): Map<string, KeyedProperties> {
  const byKey = new Map<string, { position: number; properties: IrPropertySignature[] }>();
  members.forEach((member, position) => {
    if (member.kind !== "property") {
      return;
    }
    const key = propertyKey(member.name);
    const known = byKey.get(key) ?? { position, properties: [] };
    known.properties.push(member);
    byKey.set(key, known);
  });
  return byKey;
}
