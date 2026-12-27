import { describe, expect, it } from "vitest";
import { joinedFlow, NO_FLOW, sharedFlow } from "../../src/domain/make-scripts/shared-flows.js";

const copy = (from: string, to: string) => ({ from: `file:${from}`, to: `file:${to}` });

describe("sharedFlow", () => {
  it("sharedFlow groups the keys that copies join, a chain into one group", () => {
    const flow = sharedFlow(["file:c"], [copy("a", "b"), copy("b", "c"), copy("x", "y")]);

    expect(flow.all).toEqual([
      { runs: ["file:c"], copies: [copy("a", "b"), copy("b", "c")] },
      { runs: [], copies: [copy("x", "y")] },
    ]);
  });

  it("sharedFlow keeps a repeated copy once", () => {
    const flow = sharedFlow([], [copy("a", "b"), copy("a", "b"), copy("a", "b")]);

    expect(flow.all).toEqual([{ runs: [], copies: [copy("a", "b")] }]);
  });

  it("sharedFlow joins copies that meet from both ends into one group", () => {
    const flow = sharedFlow([], [copy("a", "m"), copy("b", "m"), copy("c", "b"), copy("d", "a")]);

    expect(flow.all).toHaveLength(1);
    expect(flow.groups.get("file:d")).toBe(flow.groups.get("file:c"));
  });
});

describe("joinedFlow", () => {
  const flow = sharedFlow(["file:gen.sh"], [copy("a", "b"), copy("*.yaml", "dir/")]);

  it.each([
    ["no key", [], NO_FLOW],
    ["a function only", ["function:cat"], { runs: [], copies: [] }],
    [
      "the key a group runs, with the group of files whose name is not known",
      ["file:gen.sh"],
      { runs: ["file:gen.sh"], copies: [copy("*.yaml", "dir/")] },
    ],
    [
      "a key a group copies into",
      ["file:b"],
      { runs: [], copies: [copy("a", "b"), copy("*.yaml", "dir/")] },
    ],
    ["another file", ["file:c"], { runs: [], copies: [copy("*.yaml", "dir/")] }],
    [
      "a file whose name is not known",
      ["file:$out"],
      { runs: ["file:gen.sh"], copies: [copy("a", "b"), copy("*.yaml", "dir/")] },
    ],
  ])("joinedFlow of a use that touches %s", (_, touched, joined) => {
    const result = joinedFlow(flow, new Set(touched));

    expect({ runs: result.runs, copies: [...result.copies] }).toEqual(joined);
  });

  it("joinedFlow of a flow with no group is no flow", () => {
    expect(joinedFlow(sharedFlow([], []), new Set(["file:a"]))).toBe(NO_FLOW);
  });
});
