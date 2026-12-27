/**
 * How a query key folds the headers of one level, plain `headers` or `params.header`, by the
 * rule of the fetch client's `mergeHeaders` (ADR-041, ADR-046): the first value a level gives a
 * name replaces what the lower levels gave it, whatever its form; a value that sends nothing
 * (`sendsNothing`) is skipped; `null` removes the header, an array appends its items, and a later
 * value of the same name in the level appends when it is an array or the level joins repeated
 * names (pairs), else replaces. Names are matched in lower case, as `Headers` matches them in any
 * letter case.
 */

/** The items each header name of one level sends so far, by its name in lower case. */
export type FoldedHeaders = Map<string, readonly unknown[]>;

/**
 * One header value of a level into the headers it sends so far: `items` it sends, or `null` to
 * remove the header, appended to what the level gave the name before when `isAppend`.
 */
export function foldHeader(
  sent: FoldedHeaders,
  name: string,
  items: readonly unknown[] | null,
  isAppend: boolean,
): void {
  const prior = sent.get(name);
  const isAppended = prior !== undefined && items !== null && isAppend;
  sent.set(name, isAppended ? [...prior, ...items] : (items ?? []));
}

/**
 * Whether a header value gives no value, so the lower levels' value stays, as the fetch client
 * skips it: `undefined` and an empty array, an empty list as RFC 6570 reads it. Only `null`
 * removes a header.
 */
export function sendsNothing(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length === 0);
}

/** The items a header value sends: none for `null`, the items of an array, else the value. */
export function headerItems(value: unknown): readonly unknown[] | null {
  if (value === null) {
    return null;
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * The headers of a level by what they send, for a key: a name that sends no item is `null`,
 * which removes the lower levels' value; one item is the item, so `"a"` and `["a"]` share a key;
 * more items are their list, which the client appends in order.
 */
export function foldedHeadersKey(sent: FoldedHeaders): Record<string, unknown> {
  return Object.fromEntries(Array.from(sent, ([name, items]) => [name, itemsKey(items)]));
}

/** The items a header sends, for a key, as `foldedHeadersKey` writes them. */
function itemsKey(items: readonly unknown[]): unknown {
  if (items.length === 0) {
    return null;
  }
  return items.length === 1 ? items[0] : items;
}
