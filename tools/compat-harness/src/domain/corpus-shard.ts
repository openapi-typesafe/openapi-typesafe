/**
 * One slice of the selected corpus entries for a parallel CI job (ADR-038). The entries are dealt
 * out by their measured cost (`assignShards`), so a very large document does not share its shard
 * with a full share of other work.
 */
export interface CorpusShard {
  /** From 1 to `count`. */
  readonly index: number;
  readonly count: number;
}

/**
 * The shard a results directory holds, with the position of each of its entries in the whole
 * selection: `merge` restores the order of an unsharded run from them and checks that no entry is
 * lost.
 */
export interface ShardDescriptor extends CorpusShard {
  readonly entryPositions: Readonly<Record<string, number>>;
}

const SHARD_PATTERN = /^([1-9][0-9]*)\/([1-9][0-9]*)$/;

/** Parse `<index>/<count>`, for example `3/16`; undefined when the text is not a valid shard. */
export function parseCorpusShard(text: string): CorpusShard | undefined {
  const match = SHARD_PATTERN.exec(text);
  if (match === null) {
    return undefined;
  }
  const index = Number(match[1]);
  const count = Number(match[2]);
  return index <= count ? { index, count } : undefined;
}

/**
 * The shard (1 to `count`) of each item, by the weights in item order. The heaviest item goes
 * first, each to the shard with the least weight so far (lowest index on a tie); equal weights
 * tie by position. With equal weights this deals the items out in turn, every `count`-th item to
 * one shard.
 */
export function assignShards(weights: readonly number[], count: number): number[] {
  const loads = Array.from({ length: count }, () => 0);
  const shards = Array.from({ length: weights.length }, () => 0);
  const heaviestFirst = weights
    .map((weight, position) => ({ weight, position }))
    .sort((left, right) => right.weight - left.weight || left.position - right.position);
  for (const { weight, position } of heaviestFirst) {
    const lightest = loads.indexOf(Math.min(...loads));
    loads[lightest] = (loads[lightest] ?? 0) + weight;
    shards[position] = lightest + 1;
  }
  return shards;
}

/** The items of one shard, in their input order, with their positions in the input. */
export function selectShard<Item>(
  items: readonly Item[],
  shard: CorpusShard,
  weightOf: (item: Item) => number,
): { readonly item: Item; readonly position: number }[] {
  const shards = assignShards(items.map(weightOf), shard.count);
  return items
    .map((item, position) => ({ item, position }))
    .filter(({ position }) => shards[position] === shard.index);
}
