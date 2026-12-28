/**
 * Appends items to a list one by one. `list.push(...items)` passes every item as an argument
 * on the call stack, so a list of some hundred thousand items (the call sites of 8,000 files,
 * the lines of one large file) overflows it (ADR-048, sixth review of stage 1); a test of the
 * source forbids that form (test/source-appends.test.ts).
 */
export function appendAll<T>(list: T[], items: Iterable<T>): void {
  for (const item of items) {
    list.push(item);
  }
}
