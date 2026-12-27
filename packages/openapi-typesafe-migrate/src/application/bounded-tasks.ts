/**
 * Run `task` on each item, at most `limit` at a time, and give the results in the order of the
 * items, whatever order the tasks end in. A rejected task rejects the whole run.
 */
export async function mapBounded<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as Item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Run `task` on each item as `mapBounded` does, then give each item and its result to `keep` in
 * the order of the items, so what `keep` builds does not depend on the order the tasks end in.
 */
export async function forEachBounded<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
  keep: (item: Item, result: Result) => void,
): Promise<void> {
  const results = await mapBounded(items, limit, task);
  for (const [index, item] of items.entries()) {
    keep(item, results[index] as Result);
  }
}
