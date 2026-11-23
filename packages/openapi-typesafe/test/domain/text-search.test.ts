import { describe, expect, it } from "vitest";
import { BackwardSearch, ForwardSearch, literalPattern } from "../../src/domain/text-search.js";

describe("ForwardSearch", () => {
  it("at gives the next match at or after a position, also after the position goes back", () => {
    const search = new ForwardSearch("a@b@c", /@/);

    const found = [search.at(0), search.at(2), search.at(4), search.at(0)];

    expect(found).toEqual([1, 3, 5, 1]);
  });
});

describe("literalPattern", () => {
  it("literalPattern of text with pattern syntax matches only that text", () => {
    const pattern = literalPattern("a.?*/\\b");

    const matches = [pattern.test("a.?*/\\b"), pattern.test("ab")];

    expect(matches).toEqual([true, false]);
  });
});

describe("BackwardSearch", () => {
  it("before gives the last match before a position, also after the position goes back", () => {
    const search = new BackwardSearch("a@b@c", /@/);

    const found = [search.before(0), search.before(2), search.before(5), search.before(3)];

    expect(found).toEqual([-1, 1, 3, 1]);
  });
});
