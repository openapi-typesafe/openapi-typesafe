import type { ShardDescriptor } from "./corpus-shard.ts";
import { HarnessError, HarnessErrorCode } from "./errors.ts";

/** A stored case of a sharded command: one entry with one option set. */
export interface ShardCase {
  readonly optionSetId: string;
  readonly entryId: string;
}

/** Which cases a result file holds, and so what `mergeShardCases` checks. */
export const ShardFileCoverage = {
  /** Every entry of the selection with every option set of the file (results of a command). */
  EveryEntry: "every-entry",
  /** Some cases only (the re-measured ones). */
  SomeEntries: "some-entries",
} as const;

export type ShardFileCoverage = (typeof ShardFileCoverage)[keyof typeof ShardFileCoverage];

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.ShardsInvalid, message);
}

/**
 * The position of every selected entry, from the descriptors of all shards. Throws SHARDS_INVALID
 * unless the shards hold positions 0 to N - 1 once each: an entry in two shards, or a position no
 * shard holds, means the shards come from different splits or lost an entry.
 */
export function mergeEntryPositions(
  descriptors: readonly ShardDescriptor[],
): ReadonlyMap<string, number> {
  const positions = new Map<string, number>();
  for (const descriptor of descriptors) {
    for (const [entryId, position] of Object.entries(descriptor.entryPositions)) {
      if (positions.has(entryId)) {
        throw invalid(`Entry ${entryId} is in more than one shard`);
      }
      positions.set(entryId, position);
    }
  }
  const sorted = [...positions.values()].sort((left, right) => left - right);
  if (!sorted.every((position, rank) => position === rank)) {
    throw invalid(`The shards do not hold entries 0 to ${sorted.length - 1} once each`);
  }
  return positions;
}

/** The stored cases of one shard of a result file, with the shard that stored them. */
export interface StoredShard<Case extends ShardCase> {
  readonly descriptor: ShardDescriptor;
  readonly cases: readonly Case[];
}

/** Option set ids in the order they first appear, shard 1 first. */
function optionSetOrder(cases: readonly ShardCase[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const shardCase of cases) {
    if (!ranks.has(shardCase.optionSetId)) {
      ranks.set(shardCase.optionSetId, ranks.size);
    }
  }
  return ranks;
}

/** The position of a case's entry; throws SHARDS_INVALID when its shard does not hold the entry. */
function positionIn(descriptor: ShardDescriptor, shardCase: ShardCase): number {
  const position = descriptor.entryPositions[shardCase.entryId];
  if (position === undefined) {
    const caseId = `${shardCase.optionSetId}/${shardCase.entryId}`;
    throw invalid(`Case ${caseId} is stored by shard ${descriptor.index}, which does not hold it`);
  }
  return position;
}

/** The entries of each option set; throws SHARDS_INVALID on a case stored twice. */
function entriesByOptionSet(cases: readonly ShardCase[]): Map<string, Set<string>> {
  const entries = new Map<string, Set<string>>();
  for (const { optionSetId, entryId } of cases) {
    const ofOptionSet = entries.get(optionSetId) ?? new Set<string>();
    if (ofOptionSet.has(entryId)) {
      throw invalid(`Case ${optionSetId}/${entryId} is stored more than once`);
    }
    entries.set(optionSetId, ofOptionSet.add(entryId));
  }
  return entries;
}

function assertEveryEntry(entries: ReadonlyMap<string, Set<string>>, entryCount: number): void {
  for (const [optionSetId, ofOptionSet] of entries) {
    if (ofOptionSet.size !== entryCount) {
      const found = `${ofOptionSet.size} of ${entryCount} entries`;
      throw invalid(`Option set "${optionSetId}" has ${found}`);
    }
  }
}

/**
 * Merge the stored cases of every shard, ordered by shard index, into the list one unsharded run
 * writes: option set by option set, entries in selection order. The descriptors must have passed
 * `mergeEntryPositions`. Throws SHARDS_INVALID when a shard stores a case of an entry it does not
 * hold, a case twice, or (for a file of every entry) an entry is missing.
 */
export function mergeShardCases<Case extends ShardCase>(
  shards: readonly StoredShard<Case>[],
  coverage: ShardFileCoverage,
): Case[] {
  const ranks = optionSetOrder(shards.flatMap(({ cases }) => cases));
  const keyed = shards.flatMap(({ descriptor, cases }) =>
    cases.map((shardCase) => ({
      shardCase,
      rank: ranks.get(shardCase.optionSetId) ?? 0,
      position: positionIn(descriptor, shardCase),
    })),
  );
  keyed.sort((left, right) => left.rank - right.rank || left.position - right.position);
  const merged = keyed.map(({ shardCase }) => shardCase);
  const entries = entriesByOptionSet(merged);
  if (coverage === ShardFileCoverage.EveryEntry) {
    const entryCount = shards.reduce(
      (count, { descriptor }) => count + Object.keys(descriptor.entryPositions).length,
      0,
    );
    assertEveryEntry(entries, entryCount);
  }
  return merged;
}
