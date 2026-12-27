const SHARD_RE = /^([1-9]\d*)\/([1-9]\d*)$/;

/**
 * The part of `names` that one CI job checks: `shard` is `index/count`, counted from 1, as in
 * vitest's `--shard`, which splits by file only. Without a shard, all names. The names are dealt
 * out in turn, so neighbours, which cost about the same, go to different jobs.
 */
export function shardOf(names: readonly string[], shard: string | undefined): readonly string[] {
  if (shard === undefined) {
    return names;
  }
  const [, index, count] = (SHARD_RE.exec(shard) ?? []).map(Number);
  if (index === undefined || count === undefined || index > count) {
    throw new Error(`not a shard: "${shard}"; write index/count, such as 1/4`);
  }
  return names.filter((_name, position) => position % count === index - 1);
}
