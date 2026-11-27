import type { IrObjectType } from "../../../domain/ir/nodes.js";
import type { KeyedProperties, MemberIndex } from "../member-index.js";

/**
 * The property keys that two or more properties of an intersection's objects share, which the
 * never check of an intersection reads (`isNeverIntersection`). Every `$ref` into `paths` reads
 * the `paths` type, which `--path-params-as-types` writes as an intersection when templates
 * overlap (ADR-047): a scan of all its members at each `$ref` made the `$ref`s quadratic.
 */

/** Where a key first appears: the object it is in and its position among that one's members. */
interface Appearance {
  readonly key: string;
  readonly part: number;
  readonly position: number;
}

/** The object with the most property keys; the first of them where several have as many. */
function largestPart(byPart: readonly ReadonlyMap<string, KeyedProperties>[]): number {
  let largest = 0;
  byPart.forEach((keys, part) => {
    if (keys.size > (byPart[largest] as ReadonlyMap<string, KeyedProperties>).size) {
      largest = part;
    }
  });
  return largest;
}

/**
 * The keys that may be shared: every key of the objects but the largest, and the keys the largest
 * repeats itself. A key of the largest object alone that it holds once is shared by nothing.
 */
function candidateKeys(
  index: MemberIndex,
  objects: readonly IrObjectType[],
  byPart: readonly ReadonlyMap<string, KeyedProperties>[],
): Set<string> {
  const largest = largestPart(byPart);
  const candidates = new Set(index.repeatedKeys((objects[largest] as IrObjectType).members));
  byPart.forEach((keys, part) => {
    if (part !== largest) {
      for (const key of keys.keys()) {
        candidates.add(key);
      }
    }
  });
  return candidates;
}

/** The first appearance of the key where two or more properties have it; null otherwise. */
function sharedAppearance(
  byPart: readonly ReadonlyMap<string, KeyedProperties>[],
  key: string,
): Appearance | null {
  let first: Appearance | null = null;
  let count = 0;
  byPart.forEach((keys, part) => {
    const found = keys.get(key);
    if (found !== undefined) {
      count += found.properties.length;
      first ??= { key, part, position: found.position };
    }
  });
  return count > 1 ? first : null;
}

/**
 * The shared keys in the order a scan of every member of the objects first meets them, so the
 * check reads them, and stops, as it did when it read every key.
 */
export function sharedPropertyKeys(index: MemberIndex, objects: readonly IrObjectType[]): string[] {
  const byPart = objects.map((object) => index.propertyKeys(object.members));
  const shared = [...candidateKeys(index, objects, byPart)].flatMap((key) => {
    const appearance = sharedAppearance(byPart, key);
    return appearance === null ? [] : [appearance];
  });
  shared.sort((one, other) => one.part - other.part || one.position - other.position);
  return shared.map(({ key }) => key);
}
