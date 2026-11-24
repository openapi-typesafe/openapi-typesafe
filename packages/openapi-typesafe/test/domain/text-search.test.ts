import { describe, expect, it } from "vitest";
import { BackwardSearch, ForwardSearch, literalPattern } from "../../src/domain/text-search.js";
import { CountingMeter } from "../fakes/counting-meter.js";

describe("ForwardSearch", () => {
  it("at gives the next match at or after a position, also after the position goes back", () => {
    const search = new ForwardSearch("a@b@c", /@/);

    const found = [search.at(0), search.at(2), search.at(4), search.at(0)];

    expect(found).toEqual([1, 3, 5, 1]);
  });

  it("at counts each search it runs and nothing for a match it knows", () => {
    const meter = new CountingMeter();
    const search = new ForwardSearch("a@b@c", /@/, meter);

    search.at(0);
    search.at(1);
    search.at(2);

    expect(meter.total).toBe(2 + 2);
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

  it("before counts its searches and again from the start after going back", () => {
    const meter = new CountingMeter();
    const search = new BackwardSearch("a@b@c", /@/, meter);

    search.before(5);
    const forward = meter.total;
    search.before(2);

    expect([forward, meter.total]).toEqual([2 + 2 + 2, 6 + 2 + 2]);
  });
});
