import type { IrIndexSignature, IrType } from "../../../domain/ir/nodes.js";
import type { TemplateShape } from "../document/template-key-match.js";
import { TemplateTrie } from "./template-trie.js";

/** The key types of the raw key texts the generator writes (`` `/pets/${number}` ``), by text. */
export type RawKeyTypes = ReadonlyMap<string, readonly TemplateShape[]>;

/** Whether a key type is `string`: that signature applies only where no other one does. */
export function isStringKeyword(type: IrType): boolean {
  return type.kind === "keyword" && type.keyword === "string";
}

/**
 * The index signatures of one object type, read once for every key that reads them
 * (`signatureRead`). The signatures a key may read are found by the path segments of their
 * templates (`TemplateTrie`): a `$ref` into each of many templated paths would otherwise check
 * every signature of `paths`.
 */
export class SignatureCandidates {
  /** The signatures that are not `[key: string]`, in member order. */
  readonly others: readonly IrIndexSignature[];
  /** The `[key: string]` signature, where there is one. */
  readonly string: IrIndexSignature | undefined;
  /** Whether a signature's key type is not modeled: every key then reads an opaque type. */
  readonly isOpaque: boolean;
  /** The templates of the signatures, each with its index in `others`. */
  private readonly templates = new TemplateTrie();

  constructor(signatures: readonly IrIndexSignature[], keyTypes: RawKeyTypes) {
    this.others = signatures.filter((signature) => !isStringKeyword(signature.parameterType));
    this.string = signatures.find((signature) => isStringKeyword(signature.parameterType));
    let isOpaque = false;
    this.others.forEach((signature, index) => {
      const targets = targetsOf(signature, keyTypes);
      isOpaque ||= targets === undefined;
      for (const target of targets ?? []) {
        this.templates.add(target, index);
      }
    });
    this.isOpaque = isOpaque;
  }

  /** The signatures of `others` that may apply to the key, in member order. */
  candidatesOf(key: TemplateShape): readonly IrIndexSignature[] {
    return [...this.templates.matches(key)]
      .sort((a, b) => a - b)
      .map((index) => this.others[index] as IrIndexSignature);
  }
}

/**
 * The templates of a signature's key type; undefined for a key type the generator does not write
 * for a templated path (a callback's raw type), which is not modeled.
 */
export function targetsOf(
  signature: IrIndexSignature,
  keyTypes: RawKeyTypes,
): readonly TemplateShape[] | undefined {
  const { parameterType } = signature;
  return parameterType.kind === "raw" ? keyTypes.get(parameterType.text) : undefined;
}
