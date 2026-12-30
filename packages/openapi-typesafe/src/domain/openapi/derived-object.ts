/**
 * Objects made from an object of the document with some keys changed. Such a copy is not in the
 * document, so it remembers its original, whose place an error about one of its values names.
 */

/** Not enumerable, so no reader of the copy sees it (`Object.entries`, a spread, JSON). */
const ORIGIN = Symbol("origin");

/** `copy`, marked as made from `original`. */
export function derivedFrom<T extends object>(original: object, copy: T): T {
  return Object.defineProperty(copy, ORIGIN, { value: originOf(original) });
}

/** The document object a copy was made from; any other object is its own origin. */
export function originOf(value: object): object {
  return (value as { readonly [ORIGIN]?: object })[ORIGIN] ?? value;
}
