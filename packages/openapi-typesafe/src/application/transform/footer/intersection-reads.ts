import type { IrObjectType, IrType } from "../../../domain/ir/nodes.js";
import type { TemplateShape } from "../document/template-key-match.js";
import type { MemberIndex } from "../member-index.js";
import type { Evaluated } from "./evaluation.js";
import { keyShapesOf, UNKNOWN_KEY } from "./index-keys.js";
import { flatParts, hasDisjointPrimitives } from "./intersection-parts.js";
import { type RawKeyTypes, targetsOf } from "./signature-candidates.js";
import { TemplateTrie } from "./template-trie.js";
import type { TypeExpansion } from "./type-expansion.js";
import { isNeverIntersection } from "./type-rules.js";

/**
 * What indexing an intersection reads of it for any key, and the parts a key may read. Every
 * `$ref` into `paths` indexes the `paths` type, which `--path-params-as-types` writes as an
 * intersection of one part per template that covers a literal path, or that overlaps another
 * (ADR-047): reading every part at each `$ref` made the `$ref`s grow with the square of the paths.
 */

/** The parts of an intersection by the keys they may hold, for parts that are all object types. */
export class PartsByKey {
  private readonly byProperty = new Map<string, number[]>();
  private readonly templates = new TemplateTrie();
  /** The parts every key reads: a `[key: string]` signature, or a key type not modeled. */
  private readonly always: number[] = [];

  constructor(parts: readonly IrObjectType[], index: MemberIndex, keyTypes: RawKeyTypes) {
    parts.forEach((part, position) => {
      for (const key of index.propertyKeys(part.members).keys()) {
        const positions = this.byProperty.get(key) ?? [];
        positions.push(position);
        this.byProperty.set(key, positions);
      }
      const signatures = index.signatureCandidates(part.members, keyTypes);
      if (signatures.isOpaque || signatures.string !== undefined) {
        this.always.push(position);
        return;
      }
      for (const signature of signatures.others) {
        for (const target of targetsOf(signature, keyTypes) ?? []) {
          this.templates.add(target, position);
        }
      }
    });
  }

  /**
   * The positions of the parts that may hold the key, in part order: a property of its text, a
   * signature whose template the key may match, or a part every key reads. The other parts read
   * nothing for it (`memberRead`). Null for a key every object has (`toString`), which a part
   * without it reads as opaque, so every part counts.
   */
  partsOf(key: TemplateShape): number[] | null {
    const [text] = key.texts;
    const isLiteral = key.types.length === 0 && text !== undefined;
    if (isLiteral && text in {}) {
      return null;
    }
    const found = new Set([...this.always, ...this.templates.matches(key)]);
    for (const position of isLiteral ? (this.byProperty.get(text) ?? []) : []) {
      found.add(position);
    }
    return [...found].sort((one, other) => one - other);
  }
}

/** The facts of an intersection that do not depend on the key it is indexed by. */
export interface IntersectionFacts {
  /** The parts, nested intersections spliced in (`flatParts`). */
  readonly parts: readonly IrType[];
  /** Whether TypeScript reduces the intersection to `never`. */
  readonly isNever: boolean;
  /** The parts by key where every part is an object type; null otherwise. */
  readonly byKey: PartsByKey | null;
}

/** The evaluator as the facts of an intersection read it. */
export interface IntersectionTypes extends TypeExpansion {
  readonly keyTypes: RawKeyTypes;
}

/** The facts of an intersection with the written parts, as `owner` reads them. */
export function intersectionFacts(
  types: IntersectionTypes,
  owner: Evaluated,
  written: readonly IrType[],
): IntersectionFacts {
  const parts = flatParts(types, owner, written);
  const isNever =
    hasDisjointPrimitives(types, owner, parts) || isNeverIntersection(types, owner, parts);
  const isObjects = parts.every((part) => part.kind === "object");
  const objects = parts as readonly IrObjectType[];
  return {
    parts,
    isNever,
    byKey: isObjects ? new PartsByKey(objects, types.memberIndex, types.keyTypes) : null,
  };
}

/**
 * The parts an index may read: those that may hold one of its key shapes, or all of them where
 * the parts are not all object types, the index has no modeled key, or a shape is a key every
 * object has. A part left out reads `missing` for every shape without expanding a reference, and
 * `memberType` reads a part as `missing` unless every shape finds something there, so a missing
 * part adds nothing to the read (`partsIndex`). `${boolean}` and unions of literals give several
 * shapes.
 */
export function partsRead(
  types: IntersectionTypes,
  facts: IntersectionFacts,
  index: IrType,
): readonly IrType[] {
  const keys = keyShapesOf(types.keyTypes, index);
  const shapes = keys === null || keys === UNKNOWN_KEY ? [] : keys;
  const positions = facts.byKey === null ? null : positionsOf(facts.byKey, shapes);
  return positions === null
    ? facts.parts
    : positions.map((position) => facts.parts[position] as IrType);
}

/** The sorted positions some shape may read; null for no shape or a shape every part reads. */
function positionsOf(byKey: PartsByKey, shapes: readonly TemplateShape[]): number[] | null {
  const found = new Set<number>();
  for (const shape of shapes) {
    const positions = byKey.partsOf(shape);
    if (positions === null) {
      return null;
    }
    for (const position of positions) {
      found.add(position);
    }
  }
  return shapes.length === 0 ? null : [...found].sort((one, other) => one - other);
}
