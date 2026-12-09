import type { EffectNames, LeftName } from "./prior-names.js";

/**
 * Order-free hashes of the names a text leaves (ADR-048, seventeenth review): the files of a
 * cycle of sources are read again until what each leaves no longer changes (sourced-cycles.ts),
 * and comparing hashes costs what a layer adds, not every name of the files below it. Each name
 * gives a hash of its text, value texts and whether it is whole; a text's hash is the XOR of its
 * names', so a layer works its own out from the one below by swapping the names it sets. Two
 * lanes of 32 bits each make a chance collision negligible. The hash of the names with every one
 * partial (`partial`) is kept too, for a file sourced on some paths only, which leaves the names
 * below it partial (prior-names.ts `LayeredEffect`).
 */

/** Two lanes of 32 bits. */
export type Hash = readonly [number, number];

/** The hashes of what a text leaves: its names as they are, and all partial. */
export interface EffectHashes {
  readonly asIs: Hash;
  readonly partial: Hash;
}

/** An effect that works its hashes out itself (a layer). */
interface HashedEffect extends EffectNames {
  readonly hashes: () => EffectHashes;
}

export const EMPTY_HASH: Hash = [0, 0];
/** Two seeds, one per lane: the FNV-1a offset basis, and the low half of the 64-bit one. */
const FNV_OFFSETS = [0x811c9dc5, 0x84222325] as const;
const FNV_PRIME = 0x01000193;
const PART_SEPARATOR = "\u0000";
const OPEN_VALUES = "\u0001";

/** The FNV-1a hash of a text from one seed. */
function textHash(text: string, seed: number): number {
  let hash = seed;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

/** The hash of one name as a text leaves it, or EMPTY_HASH for no name. */
export function nameHash(left: LeftName | undefined, isWhole: boolean): Hash {
  if (left === undefined) {
    return EMPTY_HASH;
  }
  const values = left.values === undefined ? OPEN_VALUES : [...left.values].sort();
  const text = [left.name, isWhole ? "1" : "0", ...values].join(PART_SEPARATOR);
  return [textHash(text, FNV_OFFSETS[0]), textHash(text, FNV_OFFSETS[1])];
}

/** Two hashes as one: XOR, which takes a name back out as it put it in. */
export const xorHash = (left: Hash, right: Hash): Hash => [
  (left[0] ^ right[0]) >>> 0,
  (left[1] ^ right[1]) >>> 0,
];

const isHashed = (effect: EffectNames): effect is HashedEffect =>
  typeof (effect as Partial<HashedEffect>).hashes === "function";

/** The hashes of what a text leaves: a layer's own, or those of each of its names. */
export function effectHashes(effect: EffectNames): EffectHashes {
  if (isHashed(effect)) {
    return effect.hashes();
  }
  let asIs = EMPTY_HASH;
  let partial = EMPTY_HASH;
  for (const name of effect.keys()) {
    const left = effect.get(name);
    asIs = xorHash(asIs, nameHash(left, left?.isWhole === true));
    partial = xorHash(partial, nameHash(left, false));
  }
  return { asIs, partial };
}

/** A hash as one key. */
export const hashKey = ([high, low]: Hash): string => `${high}:${low}`;
