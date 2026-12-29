import { describe, expect, it } from "vitest";
import { anyOf, partsHide, textHides } from "../../src/domain/call-graph/hidden-flags.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";

/** What the second word of a command hides. */
function wordHides(word: string, isSeparatorKnown = true) {
  const [invocation] = findInvocations(`x ${word}`).invocations;
  const parts = invocation?.lexed[1]?.parts ?? [];
  return partsHide(invocation?.script.text ?? "", parts, isSeparatorKnown);
}

describe("partsHide", () => {
  it.each([
    ['"b.yaml -it"', "none", "flag"],
    ["-it", "flag", "flag"],
    ["--redoc=c.yaml", "flag", "flag"],
    ['" -it"', "none", "flag"],
    ["-", "any", "any"],
    ["b-it.yaml", "none", "none"],
    ['"b.yaml $X"', "none", "any"],
    ['"$X"', "any", "any"],
    ['"specs/$X.yaml"', "none", "none"],
  ])("partsHide %s gives %s whole and %s split", (word, whole, split) => {
    expect(wordHides(word)).toEqual({ whole, split });
  });

  it("partsHide another separator may split an old flag off at any place", () => {
    expect(wordHides('"b.yaml:-it"', false)).toEqual({ whole: "none", split: "any" });
    expect(wordHides('"b.yaml:c"', false)).toEqual({ whole: "none", split: "none" });
  });
});

describe("anyOf", () => {
  it("anyOf gives the strongest answer of each reading", () => {
    const found = anyOf([
      { whole: "none", split: "flag" },
      { whole: "any", split: "none" },
    ]);

    expect(found).toEqual({ whole: "any", split: "flag" });
    expect(anyOf([])).toEqual({ whole: "none", split: "none" });
  });
});

describe("textHides", () => {
  it("textHides reads each field of a text for the split answer", () => {
    expect(textHides("b.yaml $X")).toEqual({ whole: "none", split: "any" });
  });
});
