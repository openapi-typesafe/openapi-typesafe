/**
 * A search for the next place at or after an index, for callers that ask with indexes that never
 * go down. A found place is kept until the index passes it, and a search that finds nothing is
 * not run again, so all the searches of one pass read the text once. Asking for the next `}`
 * at each of many `{` scans the rest of the text each time without it: time that grows with
 * the square of the text.
 */
export type ForwardSearch = (from: number) => number;

/** Where nothing is found: no place at or after any later index either. */
export const NOT_FOUND = -1;
const NOT_SEARCHED = -2;

/** The search of `search` (which gives the next place at or after an index, or -1), kept. */
export function forwardSearch(search: (from: number) => number): ForwardSearch {
  let found = NOT_SEARCHED;
  return (from) => {
    if (found !== NOT_FOUND && found < from) {
      found = search(from);
    }
    return found;
  };
}

/** The next place of `part` in `text`, kept as `forwardSearch` keeps it. */
export const nextPartSearch = (text: string, part: string): ForwardSearch =>
  forwardSearch((from) => text.indexOf(part, from));
