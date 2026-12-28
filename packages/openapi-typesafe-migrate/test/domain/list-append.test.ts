import { describe, expect, it } from "vitest";
import { appendAll } from "../../src/domain/list-append.js";

/** More items than V8 takes as the arguments of one call. */
const MANY_ITEMS = 500_000;

describe("appendAll", () => {
  it("appendAll with a few items keeps their order after the list's own", () => {
    const list = [1, 2];

    appendAll(list, [3, 4]);

    expect(list).toEqual([1, 2, 3, 4]);
  });

  it("appendAll with more items than one call takes appends them all", () => {
    const list: number[] = [];

    appendAll(list, new Array<number>(MANY_ITEMS).fill(1));

    expect(list).toHaveLength(MANY_ITEMS);
  });
});
