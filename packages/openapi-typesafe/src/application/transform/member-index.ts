import type { IrIndexSignature, IrMember, IrPropertySignature } from "../../domain/ir/nodes.js";
import { propertyKey } from "./footer/evaluation.js";
import { type RawKeyTypes, SignatureCandidates } from "./footer/signature-candidates.js";

/**
 * The members of IR object types by key, for the readers of finished declarations: the declared
 * types of `--path-params-as-types` and the `--enum-values` evaluator. They read the same object
 * types again and again (`paths["/a"]["get"]` for every path, a component for every location),
 * and a linear search of a `paths` or `components` type per read made both quadratic.
 *
 * Each members array is indexed when it is first read. An index lives only as long as its owner
 * (one lookup, one evaluator), which is created once the declarations are complete and never
 * changes them: IR arrays are `readonly`, and the only in-place change, the `operations` members
 * the footer sink adds, ends before any reader is created.
 */
export class MemberIndex {
  private readonly properties = new WeakMap<
    readonly IrMember[],
    ReadonlyMap<string, IrPropertySignature>
  >();
  private readonly signatures = new WeakMap<readonly IrMember[], readonly IrIndexSignature[]>();
  private readonly candidates = new WeakMap<
    readonly IrMember[],
    WeakMap<RawKeyTypes, SignatureCandidates>
  >();

  /** The first property named `key`, as `members.find` would give it. */
  property(members: readonly IrMember[], key: string): IrPropertySignature | undefined {
    let byKey = this.properties.get(members);
    if (byKey === undefined) {
      byKey = propertiesByKey(members);
      this.properties.set(members, byKey);
    }
    return byKey.get(key);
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

function propertiesByKey(members: readonly IrMember[]): Map<string, IrPropertySignature> {
  const byKey = new Map<string, IrPropertySignature>();
  for (const member of members) {
    // The first property of a key wins, as a linear search finds it.
    if (member.kind === "property" && !byKey.has(propertyKey(member.name))) {
      byKey.set(propertyKey(member.name), member);
    }
  }
  return byKey;
}
