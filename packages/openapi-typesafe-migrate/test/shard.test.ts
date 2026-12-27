import { describe, expect, it } from "vitest";
import { shardOf } from "./support/shard.js";

const NAMES = ["a", "b", "c", "d", "e"];

describe("shardOf", () => {
  it("shardOf without a shard gives every name", () => {
    expect(shardOf(NAMES, undefined)).toEqual(NAMES);
  });

  it("shardOf over all shards gives every name once", () => {
    const dealt = ["1/3", "2/3", "3/3"].flatMap((shard) => shardOf(NAMES, shard));

    expect(dealt.sort()).toEqual(NAMES);
  });

  it.each(["", "0/3", "4/3", "2", "a/b"])("shardOf of %j throws", (shard) => {
    expect(() => shardOf(NAMES, shard)).toThrow("not a shard");
  });
});
