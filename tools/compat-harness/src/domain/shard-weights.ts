/** Time one case of a command took for one entry: a generator run, or a type check. */
export interface EntryCost {
  readonly entryId: string;
  readonly durationMs: number;
}

/** Without measured weights every entry weighs the same, and the shards take entries in turn. */
const UNMEASURED_WEIGHT = 1;
const MS_PER_SECOND = 1000;

/**
 * The weight of each entry for `assignShards`: its measured cost (`corpus/shard-weights.json`,
 * ADR-038). An entry the table does not have (new in the corpus) weighs the median of the table,
 * a typical document.
 */
export function shardWeightOf(weights: ReadonlyMap<string, number>): (entryId: string) => number {
  const sorted = [...weights.values()].sort((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length / 2)] ?? UNMEASURED_WEIGHT;
  return (entryId) => weights.get(entryId) ?? median;
}

/**
 * The cost of each entry: the seconds of all its measured cases, rounded up so that a measured
 * entry never weighs nothing. Entries in the order the costs first name them.
 */
export function measureShardWeights(costs: readonly EntryCost[]): Map<string, number> {
  const milliseconds = new Map<string, number>();
  for (const cost of costs) {
    milliseconds.set(cost.entryId, (milliseconds.get(cost.entryId) ?? 0) + cost.durationMs);
  }
  return new Map(
    [...milliseconds].map(([entryId, total]) => [entryId, Math.ceil(total / MS_PER_SECOND)]),
  );
}
