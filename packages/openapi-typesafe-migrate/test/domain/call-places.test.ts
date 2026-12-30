import { describe, expect, it } from "vitest";
import { CallPlaces, commandSpan } from "../../src/domain/call-graph/call-places.js";

const PATH = "a.sh";
const placeAt = (at: number, line = 1) => ({
  ...{ path: PATH, at },
  locations: new Set([`${PATH}:${line}`]),
});
const command = (start: number, end: number) => ({
  ...{ path: PATH, location: `${PATH}:1` },
  span: { start, end },
});

describe("CallPlaces", () => {
  it("at two commands of one line finds the one that holds the call", () => {
    const places = new CallPlaces<string>();
    places.add(command(20, 30), "second");
    places.add(command(0, 10), "first");

    expect([5, 10, 15, 25].map((at) => places.at(placeAt(at)))).toEqual([
      ["first"],
      [],
      [],
      ["second"],
    ]);
  });

  it("at a command among the words of another finds both", () => {
    const places = new CallPlaces<string>();
    places.add(command(0, 40), "outer");
    places.add(command(5, 10), "inner");
    places.add(command(12, 20), "next");

    expect(places.at(placeAt(7))).toEqual(["inner", "outer"]);
    expect(places.at(placeAt(30))).toEqual(["outer"]);
  });

  it("add after a question finds the new command", () => {
    const places = new CallPlaces<string>();
    places.add(command(0, 10), "first");
    places.at(placeAt(5));
    places.add(command(20, 30), "second");

    expect(places.at(placeAt(25))).toEqual(["second"]);
  });

  it("at a command with no known span finds it by its line", () => {
    const places = new CallPlaces<string>();
    places.add({ path: PATH, location: `${PATH}:2` }, "line");

    expect(places.at(placeAt(5, 2))).toEqual(["line"]);
    expect(places.at(placeAt(5, 3))).toEqual([]);
  });
});

describe("commandSpan", () => {
  const words = [
    { start: 0, end: 3 },
    { start: 4, end: 7 },
  ];

  it("commandSpan of words in order spans them", () => {
    expect(commandSpan(words, (index) => index + 10)).toEqual({ start: 10, end: 17 });
  });

  it("commandSpan of words in another order or at no known place is none", () => {
    expect(commandSpan(words, (index) => 100 - index)).toBeUndefined();
    expect(commandSpan(words, undefined)).toBeUndefined();
    expect(commandSpan([], (index) => index)).toBeUndefined();
  });
});
