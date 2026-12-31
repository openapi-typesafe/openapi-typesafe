/**
 * The text a run writes with `JSON.stringify`. The block counter
 * (`test/support/executed-blocks.ts`) sees one block for a call of any length, so a key that holds
 * the key of the level above it looks linear to it while its text doubles with every level.
 */
export async function writtenJsonLength(work: () => Promise<unknown>): Promise<number> {
  const original = JSON.stringify;
  let length = 0;
  JSON.stringify = ((...args: Parameters<typeof original>) => {
    const text = original(...args);
    length += text?.length ?? 0;
    return text;
  }) as typeof original;
  try {
    await work();
  } finally {
    JSON.stringify = original;
  }
  return length;
}
