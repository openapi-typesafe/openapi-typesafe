/**
 * The text a run copies out of strings. The block counter (`test/support/executed-blocks.ts`)
 * sees one block for a `slice` of any length, so a loop that slices every prefix of a key looks
 * linear to it while it copies text that grows with the square of the key. This count adds the
 * length of every string `slice`, `substring`, `substr` and `split` return during the run.
 */

const SLICING_METHODS = ["slice", "substring", "substr", "split"] as const;

type SlicingMethod = (typeof SLICING_METHODS)[number];

/** The length of a method's result: a string, or the pieces of a split. */
function lengthOf(result: unknown): number {
  if (typeof result === "string") {
    return result.length;
  }
  return Array.isArray(result)
    ? result.reduce((sum: number, piece) => sum + String(piece).length, 0)
    : 0;
}

/**
 * Runs `work` with the slicing methods of `String.prototype` counted, and returns the code units
 * they returned. The methods are restored after the run, also when it fails.
 */
export async function slicedCodeUnits(work: () => Promise<unknown>): Promise<number> {
  const originals = new Map<SlicingMethod, (...args: unknown[]) => unknown>();
  let codeUnits = 0;
  const prototype = String.prototype as unknown as Record<
    SlicingMethod,
    (...args: unknown[]) => unknown
  >;
  for (const name of SLICING_METHODS) {
    const original = prototype[name];
    originals.set(name, original);
    prototype[name] = function counted(this: string, ...args: unknown[]): unknown {
      const result = original.apply(this, args);
      codeUnits += lengthOf(result);
      return result;
    };
  }
  try {
    await work();
  } finally {
    for (const [name, original] of originals) {
      prototype[name] = original;
    }
  }
  return codeUnits;
}
