import { describe, expect, it } from "vitest";
import { forwardSearch, NOT_FOUND } from "../../src/domain/forward-search.js";

/** The `$${` openings of the adversarial text, none of them closed. */
const OPENINGS = 200_000;
const OPENING = "$${";

/** A forward search over `text` for `part` that counts how often it searches. */
function countedSearch(text: string, part: string) {
  const searches = { count: 0 };
  const search = forwardSearch((from) => {
    searches.count++;
    return text.indexOf(part, from);
  });
  return { search, searches };
}

describe("forwardSearch", () => {
  it("forwardSearch searches once for a part that no opening of a long text closes", () => {
    const text = OPENING.repeat(OPENINGS);
    const { search, searches } = countedSearch(text, "}");

    const found = Array.from({ length: OPENINGS }, (_, index) => search(index * OPENING.length));

    expect(found.every((place) => place === NOT_FOUND)).toBe(true);
    expect(searches.count).toBe(1);
  });

  it("forwardSearch keeps a found place until an index passes it", () => {
    const { search, searches } = countedSearch("a}b}c", "}");

    const found = [0, 1, 2, 3, 4].map(search);

    expect(found).toEqual([1, 1, 3, 3, NOT_FOUND]);
    expect(searches.count).toBe(3);
  });
});
