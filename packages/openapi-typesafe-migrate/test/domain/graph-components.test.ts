import { describe, expect, it } from "vitest";
import { graphComponents } from "../../src/domain/graph-components.js";

/** The components of a graph written as `node: targets`, each sorted, in the order found. */
function componentsOf(graph: Readonly<Record<string, readonly string[]>>): string[][] {
  const { components } = graphComponents(Object.keys(graph), (node) => graph[node] ?? []);
  return components.map((component) => [...component].sort());
}

describe("graphComponents", () => {
  it.each([
    ["a chain, sinks first", { a: ["b"], b: ["c"], c: [] }, [["c"], ["b"], ["a"]]],
    ["a cycle", { a: ["b"], b: ["a"] }, [["a", "b"]]],
    ["a node that leads to itself", { a: ["a"] }, [["a"]]],
    ["a cycle that leads on", { a: ["b"], b: ["c", "a"], c: [] }, [["c"], ["a", "b"]]],
    ["two separate nodes", { a: [], b: [] }, [["a"], ["b"]]],
    ["an edge to a node not listed", { a: ["x"] }, [["x"], ["a"]]],
    [
      "a cycle reached from two sides",
      { a: ["c"], b: ["c"], c: ["d"], d: ["c"] },
      [["c", "d"], ["a"], ["b"]],
    ],
  ])("graphComponents finds %s", (_, graph, expected) => {
    expect(componentsOf(graph)).toEqual(expected);
  });

  it("graphComponents gives each node its component", () => {
    const { componentOf } = graphComponents(["a", "b"], (node) => (node === "a" ? ["b"] : ["a"]));

    expect([componentOf.get("a"), componentOf.get("b")]).toEqual([0, 0]);
  });

  // A chain of includes as long as the project must not use the call stack.
  it("graphComponents walks a chain of many nodes", () => {
    const length = 100_000;
    const nodes = Array.from({ length }, (_, index) => index);

    const { components } = graphComponents(nodes, (node) => (node + 1 < length ? [node + 1] : []));

    expect([components.length, components[0], components.at(-1)]).toEqual([
      length,
      [length - 1],
      [0],
    ]);
  });
});
