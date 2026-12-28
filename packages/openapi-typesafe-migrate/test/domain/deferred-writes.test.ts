import { describe, expect, it } from "vitest";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { builtinReplacements } from "../../src/domain/shell-policy/builtin-replacements.js";
import { deferredWrites, isDeferredAt } from "../../src/domain/shell-policy/deferred-writes.js";

/** The deferred writes of a text, with their names in order (`any` for any name). */
function deferredOf(text: string) {
  const { invocations } = findInvocations(text);
  return deferredWrites(invocations, builtinReplacements(invocations)).map(({ from, names }) => ({
    from,
    names: names === undefined ? "any" : [...names],
  }));
}

describe("deferredWrites", () => {
  it("deferredWrites of a DEBUG trap gives the names its action writes from the trap on", () => {
    expect(deferredOf("echo\ntrap 'v=-it; read w' DEBUG\n")).toEqual([
      { from: 5, names: ["v", "w"] },
    ]);
  });

  it("deferredWrites of an EXIT trap gives none", () => {
    expect(deferredOf("trap 'v=1' EXIT\ntrap 'v=1' 0\ntrap 'v=1' exit\n")).toEqual([]);
  });

  it("deferredWrites of a trap on EXIT and a signal reads the action", () => {
    expect(deferredOf("trap 'v=1' EXIT INT\n")).toEqual([{ from: 0, names: ["v"] }]);
  });

  it("deferredWrites of a trap after -- reads its action", () => {
    expect(deferredOf("trap -- 'v=1' INT\n")).toEqual([{ from: 0, names: ["v"] }]);
  });

  it("deferredWrites of a print, a reset or an ignore gives none", () => {
    expect(deferredOf("trap -p\ntrap - INT\ntrap '' INT\ntrap 'v=1'\n")).toEqual([]);
  });

  it("deferredWrites of an action the run gives writes any name", () => {
    expect(deferredOf('trap "$cleanup" INT\n')).toEqual([{ from: 0, names: "any" }]);
  });

  it("deferredWrites of an action that runs a function of the text writes any name", () => {
    expect(deferredOf("put() { v=1; }\ntrap put INT\n")).toEqual([{ from: 15, names: "any" }]);
  });

  it("deferredWrites of an action whose own command writes any name writes any name", () => {
    expect(deferredOf("trap 'eval \"$x\"' INT\n")).toEqual([{ from: 0, names: "any" }]);
  });

  it("deferredWrites of a trap in a function body runs from the start", () => {
    expect(deferredOf("echo\ng() { trap 'v=1' INT; }\n")).toEqual([{ from: 0, names: ["v"] }]);
  });

  it("deferredWrites of a trap a function replaces gives none", () => {
    expect(deferredOf("trap() { :; }\ntrap 'v=1' INT\n")).toEqual([]);
  });
});

describe("isDeferredAt", () => {
  const deferred = [{ from: 10, names: new Set(["v"]) }];

  it("isDeferredAt of a covered name after the trap is true", () => {
    expect(isDeferredAt(deferred, "v", 11)).toBe(true);
  });

  it("isDeferredAt before the trap or of another name is false", () => {
    expect([isDeferredAt(deferred, "v", 5), isDeferredAt(deferred, "w", 11)]).toEqual([
      false,
      false,
    ]);
  });

  it("isDeferredAt of a write of any name covers every name", () => {
    expect(isDeferredAt([{ from: 0, names: undefined }], "w", 1)).toBe(true);
  });
});
