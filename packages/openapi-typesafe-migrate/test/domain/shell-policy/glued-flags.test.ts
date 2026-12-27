import { describe, expect, it } from "vitest";
import { baseFinals, type FinalsStage } from "../../../src/domain/dockerfile-stage-finals.js";
import { ResolvedValues } from "../../../src/domain/resolved-values.js";
import { stackAfter } from "../../../src/domain/shell-policy/folder-stack.js";
import { gluedFlags, gluedSignature } from "../../../src/domain/shell-policy/glued-flags.js";
import { gluedPieces } from "../../../src/domain/shell-policy/glued-pieces.js";
import type { KnowledgePiece } from "../../../src/domain/shell-policy/knowledge-pieces.js";
import type { ShellWord } from "../../../src/domain/shell-word-parts.js";

/**
 * The pieces round 12 added: glued words and the flags their pieces spell, the stage tree walk
 * of Docker sets, `dirs -c`, and cycles of values that pass words round.
 */

const text = (value: string): KnowledgePiece => ({ kind: "text", text: value });
const values = (...list: string[]): KnowledgePiece => ({
  kind: "values",
  values: list,
  isQuoted: false,
});
const OPEN: KnowledgePiece = { kind: "open", reason: "parameter", isQuoted: false };
const DOLLAR = "$";

describe("gluedPieces", () => {
  it("gluedPieces splits text from the expansions glued to it, each quoted or not", () => {
    const raw = `-${DOLLAR}F"${DOLLAR}{G}t"`;

    expect(gluedPieces(raw)).toEqual([
      { kind: "text", text: "-" },
      { kind: "expansion", raw: `${DOLLAR}F`, at: 1, isQuoted: false },
      { kind: "text", text: '"' },
      { kind: "expansion", raw: `${DOLLAR}{G}`, at: 4, isQuoted: true },
      { kind: "text", text: 't"' },
    ]);
  });

  it("gluedPieces keeps a single-quoted or escaped dollar as text, the escape removed", () => {
    expect(gluedPieces(`'${DOLLAR}F'\\${DOLLAR}G`)).toEqual([
      { kind: "text", text: `'${DOLLAR}F'${DOLLAR}G` },
    ]);
  });
});

describe("gluedFlags", () => {
  it("gluedFlags finds a flag that a value spells with the text next to it", () => {
    expect(gluedFlags([values("-i", "-x"), text("t")])).toEqual(["-it"]);
    expect(gluedFlags([text("-"), values("it")])).toEqual(["-it"]);
  });

  it("gluedFlags reads quotes as quoting and finds no flag in other text", () => {
    expect(gluedFlags([text('"'), values("-i"), text('t"')])).toEqual(["-it"]);
    expect(gluedFlags([text("-"), values("x")])).toEqual([]);
  });

  it("gluedFlags lets an open piece be any text", () => {
    expect(gluedFlags([text("-"), OPEN]).length).toBeGreaterThan(0);
    expect(gluedFlags([text("a.yaml"), OPEN])).toEqual([]);
  });

  it("gluedSignature tells apart values that spell flags with other text", () => {
    expect(gluedSignature("-i")).not.toBe(gluedSignature("-x"));
    expect(gluedSignature("%")).toBe(gluedSignature("^"));
  });
});

describe("baseFinals", () => {
  it("baseFinals gives each stage the last set of its bases, a chain of any length", () => {
    const count = 8000;
    const stages: FinalsStage<number>[] = Array.from({ length: count }, (_, index) => ({
      base: index - 1,
      lastEnv: index % 2 === 0 ? new Map([["F", index]]) : new Map<string, number>(),
      read: new Set(["F"]),
    }));

    const finals = baseFinals(stages);

    expect(finals[0]?.get("F")).toBeUndefined();
    expect(finals[count - 1]?.get("F")).toBe(count - 2);
  });
});

describe("stackAfter and `dirs`", () => {
  const word = (value: string): ShellWord => ({ value, raw: value, start: 0, end: value.length });
  const targetOf = () => ["x"];

  it("stackAfter clears all but the current folder for `dirs -c` and keeps it for `dirs`", () => {
    const stack = [["a"], ["b"], ["c"]];

    expect(stackAfter([word("dirs"), word("-c")], stack, targetOf)).toEqual([["a"]]);
    expect(stackAfter([word("dirs")], stack, targetOf)).toEqual(stack);
  });
});

describe("ResolvedValues and cycles", () => {
  /** Keys 0 and 1 read each other; key 0 also reads key 2, whose value is "x". */
  const graph: Record<number, number[]> = { 0: [1, 2], 1: [0], 2: [] };
  const compute = (key: number, resolvedOf: (key: number) => string | undefined) => {
    if (key === 2) {
      return "x";
    }
    const parts = (graph[key] ?? []).map(resolvedOf);
    return parts.includes(undefined) ? undefined : parts.join(" ").trim();
  };

  it("ResolvedValues joins the words that reach a cycle of keys that pass words round", () => {
    const resolved = new ResolvedValues<string>({
      dependencies: (key) => graph[key] ?? [],
      compute,
      cycles: { joinsWords: () => true, empty: "", join: (list) => list.join(" ").trim() },
    });

    expect([resolved.at(0), resolved.at(1)]).toEqual(["x", "x"]);
  });

  it("ResolvedValues leaves a cycle open without a join", () => {
    const resolved = new ResolvedValues<string>({
      dependencies: (key) => graph[key] ?? [],
      compute,
    });

    expect([resolved.at(0), resolved.at(1), resolved.at(2)]).toEqual([undefined, undefined, "x"]);
  });
});
