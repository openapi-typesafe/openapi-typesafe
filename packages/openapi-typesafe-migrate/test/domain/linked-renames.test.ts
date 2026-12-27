import { describe, expect, it } from "vitest";
import { decideGroups } from "../../src/domain/linked-renames.js";

describe("decideGroups", () => {
  it("decideGroups renames a group whose members do not refuse", () => {
    const decided = decideGroups([
      { ends: ["a"], refusal: undefined },
      { ends: ["a", "b"], refusal: undefined },
    ]);

    expect(decided).toEqual([undefined, undefined]);
  });

  it("decideGroups gives every member of a chain the refusal of one", () => {
    const decided = decideGroups([
      { ends: ["a"], refusal: undefined },
      { ends: ["a", "b"], refusal: undefined },
      { ends: ["b", "c"], refusal: "caller" },
      { ends: ["d"], refusal: undefined },
    ]);

    expect(decided).toEqual(["caller", "caller", "caller", undefined]);
  });

  it("decideGroups decides a cycle of links as one group", () => {
    const decided = decideGroups([
      { ends: ["a", "b"], refusal: undefined },
      { ends: ["b", "c"], refusal: undefined },
      { ends: ["c", "a"], refusal: "first" },
      { ends: ["a"], refusal: "second" },
    ]);

    expect(decided).toEqual(["first", "first", "first", "first"]);
  });

  it("decideGroups joins a ring of 5000 links in near-linear time", () => {
    const size = 5000;
    const members = Array.from({ length: size }, (_, index) => ({
      ends: [`v${index}`, `v${(index + 1) % size}`],
      refusal: index === size - 1 ? "last" : undefined,
    }));

    const decided = decideGroups(members);

    expect(new Set(decided)).toEqual(new Set(["last"]));
  });
});
