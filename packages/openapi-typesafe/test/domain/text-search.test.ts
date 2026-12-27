import { describe, expect, it } from "vitest";
import { ScannedText } from "../../src/domain/scanned-text.js";
import { BackwardSearch, ForwardSearch } from "../../src/domain/text-search.js";
import { USER_INFO_ENDS } from "../../src/domain/url-patterns.js";

describe("ForwardSearch", () => {
  it("at gives the next match at or after a position, also after the position goes back", () => {
    const search = new ForwardSearch(new ScannedText("a@b@c"), USER_INFO_ENDS);

    const found = [search.at(0), search.at(2), search.at(4), search.at(0)];

    expect(found).toEqual([1, 3, 5, 1]);
  });

  it("at reads from its position to each match it finds, and nothing for one it knows", () => {
    const text = new ScannedText("a@b@c");
    const search = new ForwardSearch(text, USER_INFO_ENDS);

    search.at(0);
    search.at(1);
    search.at(2);

    expect(text.readCount).toBe(3 + 3);
  });
});

describe("BackwardSearch", () => {
  it("before gives the last match before a position, also after the position goes back", () => {
    const search = new BackwardSearch(new ScannedText("a@b@c"), USER_INFO_ENDS);

    const found = [search.before(0), search.before(2), search.before(5), search.before(3)];

    expect(found).toEqual([-1, 1, 3, 1]);
  });

  it("before reads the text once going forward, and again from the start after going back", () => {
    const text = new ScannedText("a@b@c");
    const search = new BackwardSearch(text, USER_INFO_ENDS);

    search.before(5);
    const forward = text.readCount;
    search.before(2);

    expect([forward, text.readCount]).toEqual([3 + 3 + 2, 8 + 3 + 3]);
  });

  it("before asked for the same position again reads nothing more", () => {
    const text = new ScannedText("a@b@c");
    const search = new BackwardSearch(text, USER_INFO_ENDS);
    search.before(3);
    const once = text.readCount;

    const again = search.before(3);

    expect([again, text.readCount]).toEqual([1, once]);
  });
});
