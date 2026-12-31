import { DocumentValueError } from "./invalid-value-error.js";
import { childPointer, ROOT_POINTER } from "./json-pointer.js";

/** An object of the document still to be searched, and its pointer. */
interface Visit {
  readonly node: object;
  readonly pointer: string;
}

/** The pointer of an object in the document, by identity; its first place when it is shared. */
export function pointerOfObject(document: unknown, wanted: object): string | undefined {
  const visits: Visit[] = [];
  const seen = new Set<unknown>();
  const visit = (node: unknown, pointer: string) => {
    if (typeof node === "object" && node !== null && !seen.has(node)) {
      seen.add(node);
      visits.push({ node, pointer });
    }
  };
  visit(document, ROOT_POINTER);
  // The list grows as it is read; a stack of calls would overflow on a deep document.
  for (const { node, pointer } of visits) {
    if (node === wanted) {
      return pointer;
    }
    for (const [key, value] of Object.entries(node)) {
      visit(value, childPointer(pointer, key));
    }
  }
  return undefined;
}

/**
 * What to throw for an error of a step that read `document`: an error about one of its values
 * gets its place, and any other error stays as it is. An object that is not in the document (one
 * that a callback made) has no place there, so its error stays too.
 */
export function withPlaceNamed(error: unknown, document: unknown): unknown {
  if (!(error instanceof DocumentValueError) || error.holder === undefined) {
    return error;
  }
  const pointer = pointerOfObject(document, error.holder);
  return pointer === undefined ? error : error.at(pointer);
}

/** Run a step that reads `document`, and name the place of a value it cannot read. */
export function withPlacesNamed<T>(document: unknown, run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw withPlaceNamed(error, document);
  }
}
