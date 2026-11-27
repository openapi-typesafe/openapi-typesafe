import type { Segment } from "./template-segments.js";

/**
 * The texts of the signature trie's edges, each with an id, and a key's segments indexed by them
 * once (`KeyIndex`). The walk of a key then compares ids, never characters: every node that
 * reaches a key segment would otherwise read its text again.
 */

/** The texts of the trie's literal segments, each with an id. */
export class LiteralIds {
  private readonly ids = new Map<string, number>();

  /** The id of the text, which gets the next id where it has none. */
  idOf(text: string): number {
    const known = this.ids.get(text);
    if (known !== undefined) {
      return known;
    }
    this.ids.set(text, this.ids.size);
    return this.ids.size - 1;
  }

  /** The id of the text; undefined where no literal segment has it. */
  find(text: string): number | undefined {
    return this.ids.get(text);
  }
}

/** One character step of the leading texts: the texts that end here have an id. */
class LeadingStep {
  readonly next = new Map<number, LeadingStep>();
  id: number | undefined;
}

/**
 * The leading texts of the trie's open edges (the text before a placeholder in its segment), in
 * one character trie shared by every node, each text with an id.
 */
export class LeadingIds {
  private readonly root = new LeadingStep();
  private count = 0;

  /** The id of the text, which gets the next id where it has none. */
  idOf(text: string): number {
    let step = this.root;
    for (let at = 0; at < text.length; at += 1) {
      const code = text.charCodeAt(at);
      const next = step.next.get(code) ?? new LeadingStep();
      step.next.set(code, next);
      step = next;
    }
    step.id ??= this.count++;
    return step.id;
  }

  /** The ids of the leading texts that start the text, read one character a step. */
  prefixesOf(text: string): readonly number[] {
    const ids: number[] = [];
    let step: LeadingStep | undefined = this.root;
    for (let at = 0; step !== undefined; at += 1) {
      if (step.id !== undefined) {
        ids.push(step.id);
      }
      step = at < text.length ? step.next.get(text.charCodeAt(at)) : undefined;
    }
    return ids;
  }
}

/** The first entry of the sorted positions at or after `from`; undefined where none is. */
function firstFrom(positions: readonly number[] | undefined, from: number): number | undefined {
  if (positions === undefined) {
    return undefined;
  }
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((positions[middle] as number) < from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return positions[low];
}

function addAt(byId: Map<number, number[]>, id: number, position: number): void {
  const positions = byId.get(id) ?? [];
  positions.push(position);
  byId.set(id, positions);
}

/** For each position, the segments from it to the end and the leading ids they start with. */
function readCostsOf(leadingsAt: readonly (readonly number[])[]): number[] {
  const costs: number[] = new Array(leadingsAt.length + 1).fill(0);
  for (let position = leadingsAt.length - 1; position >= 0; position -= 1) {
    const ids = leadingsAt[position] as readonly number[];
    costs[position] = (costs[position + 1] as number) + 1 + ids.length;
  }
  return costs;
}

/**
 * A key's segments by the trie's ids, read once: at each position, the id of its literal text and
 * the ids of the leading texts it starts with; and for each id, the positions that have it.
 */
export class KeyIndex {
  readonly length: number;
  readonly literalAt: readonly (number | undefined)[];
  readonly leadingsAt: readonly (readonly number[])[];
  /** The steps of one binary search over the positions of an id. */
  readonly searchSteps: number;
  private readonly literalPositions = new Map<number, number[]>();
  private readonly leadingPositions = new Map<number, number[]>();
  /** For each position, the ids a reading from it to the end meets: one per segment and leading. */
  private readonly readCosts: number[];

  constructor(segments: readonly Segment[], literals: LiteralIds, leadings: LeadingIds) {
    this.length = segments.length;
    this.literalAt = segments.map((segment) =>
      segment.literal === undefined ? undefined : literals.find(segment.literal),
    );
    this.leadingsAt = segments.map((segment) => leadings.prefixesOf(segment.leading));
    this.searchSteps = Math.ceil(Math.log2(this.length + 1));
    this.readCosts = readCostsOf(this.leadingsAt);
    this.literalAt.forEach((id, position) => {
      if (id !== undefined) {
        addAt(this.literalPositions, id, position);
      }
    });
    this.leadingsAt.forEach((ids, position) => {
      for (const id of ids) {
        addAt(this.leadingPositions, id, position);
      }
    });
  }

  /** The ids a reading of the key from the position to its end meets. */
  readCostFrom(position: number): number {
    return this.readCosts[position] ?? 0;
  }

  /** The first position at or after `from` whose segment is the literal of the id. */
  firstLiteral(id: number, from: number): number | undefined {
    return firstFrom(this.literalPositions.get(id), from);
  }

  /** The first position at or after `from` whose segment starts with the leading text of the id. */
  firstLeading(id: number, from: number): number | undefined {
    return firstFrom(this.leadingPositions.get(id), from);
  }
}
