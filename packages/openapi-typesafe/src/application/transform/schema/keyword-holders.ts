import type { PointerSegment } from "../../../domain/openapi/json-pointer.js";
import { isBaseParts } from "./base-parts.js";
import type { BasePart, BaseParts, BaseSchema } from "./base-types.js";

/** One of the parts of a schema: its list, and its index, which it keeps in the steps below. */
export interface Sibling {
  readonly index: number;
  readonly list: BaseParts;
}

/** The siblings whose schemas have one keyword, and those that have each key of its value. */
interface Holders {
  readonly all: Sibling[];
  readonly byKey: Map<string, Sibling[]>;
}

const NO_SIBLINGS: readonly Sibling[] = [];

/** Adds a sibling once: its schemas are noted one after another. */
function addTo(siblings: Sibling[], sibling: Sibling): void {
  if (siblings.at(-1) !== sibling) {
    siblings.push(sibling);
  }
}

/** What a node has at a key; a key such as `constructor` finds no member of `Object.prototype`. */
export function ownValueAt(node: unknown, key: string): unknown {
  const isHolder = typeof node === "object" && node !== null && Object.hasOwn(node, key);
  return isHolder ? (node as Readonly<Record<string, unknown>>)[key] : undefined;
}

function noteBase(holders: Holders, base: BaseSchema, keyword: string, sibling: Sibling): void {
  const value = ownValueAt(base.node, keyword);
  if (value === undefined) {
    return;
  }
  addTo(holders.all, sibling);
  for (const key of typeof value === "object" && value !== null ? Object.keys(value) : []) {
    const known = holders.byKey.get(key) ?? [];
    addTo(known, sibling);
    holders.byKey.set(key, known);
  }
}

/**
 * Which parts of a schema (`SiblingParts`) can have a schema at a step, so that a step to a
 * property of one part does not read the thousands of others. A list that two parts share (the
 * same `$ref` in each) is noted for the first alone; the others are `unread`, and every step
 * reads them.
 */
export class KeywordHolders {
  private readonly bases: (readonly [BaseSchema, Sibling])[] = [];
  private readonly unread = new Set<Sibling>();
  private readonly byKeyword = new Map<string, Holders>();

  constructor(siblings: readonly Sibling[]) {
    const seen = new Set<BasePart>();
    for (const sibling of siblings) {
      this.collect(sibling, seen);
    }
  }

  /** The siblings that can have a schema at the segments, in order. */
  holding(segments: readonly PointerSegment[]): readonly Sibling[] {
    const [keyword, key] = segments;
    const holders = this.holdersOf(String(keyword));
    const found = key === undefined ? holders.all : holders.byKey.get(String(key));
    if (this.unread.size === 0) {
      return found ?? NO_SIBLINGS;
    }
    const merged = new Set([...(found ?? []), ...this.unread]);
    return [...merged].sort((left, right) => left.index - right.index);
  }

  private collect(sibling: Sibling, seen: Set<BasePart>): void {
    const pending: BasePart[] = [sibling.list];
    for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
      if (!isBaseParts(part)) {
        this.bases.push([part, sibling]);
      } else if (seen.has(part)) {
        this.unread.add(sibling);
      } else {
        seen.add(part);
        for (const item of part.items) {
          pending.push(item);
        }
      }
    }
  }

  private holdersOf(keyword: string): Holders {
    const known = this.byKeyword.get(keyword);
    if (known !== undefined) {
      return known;
    }
    const holders: Holders = { all: [], byKey: new Map() };
    for (const [base, sibling] of this.bases) {
      noteBase(holders, base, keyword, sibling);
    }
    this.byKeyword.set(keyword, holders);
    return holders;
  }
}
