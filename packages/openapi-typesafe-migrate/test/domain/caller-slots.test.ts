import { describe, expect, it } from "vitest";
import type { ArgPiece } from "../../src/domain/call-graph/caller-slots.js";
import { fillingOf } from "../../src/domain/call-graph/slot-filling.js";
import type { PositionalSlot as Slot } from "../../src/domain/shell-lexer/parameter-forms.js";

/**
 * The pieces of a call that fill a slot of its callee, checked against bash 5 (the oracle
 * printed the received arguments for each shape; docs/architecture/migrate-call-graph.md).
 */

const word = (value: string, isOneField = true): ArgPiece => ({
  kind: "written",
  value,
  isOneField,
});
const forward = (slot: Slot, isOneField = false): ArgPiece => ({
  kind: "forward",
  slot,
  isSplit: false,
  isOneField,
});
const at = (position: number): Slot => ({ kind: "at", position });
const from = (position: number): Slot => ({ kind: "from", position });

/** The written values, the forwarded slots and the exactness of a filling. */
function filled(pieces: readonly ArgPiece[], slot: Slot) {
  const { written, forwards, isExact } = fillingOf(pieces, slot);
  return {
    words: written.map(({ value }) => value),
    slots: forwards.map((one) => one.slot),
    isExact,
  };
}

describe("fillingOf", () => {
  it("fillingOf gives the word at a proven position to an at slot", () => {
    expect(filled([word("x"), word("-it")], at(2))).toEqual({
      words: ["-it"],
      slots: [],
      isExact: true,
    });
  });

  it("fillingOf gives every word from a position to a from slot", () => {
    expect(filled([word("x"), word("-it"), word("--enum")], from(2))).toEqual({
      words: ["-it", "--enum"],
      slots: [],
      isExact: true,
    });
  });

  it("fillingOf gives the words past an unproven one to an at slot, not exact", () => {
    // bash: `f $X -it` with `$2`: X unset gives "", X=a gives -it, X='a b' gives b.
    expect(filled([word("$X", false), word("-it")], at(2))).toEqual({
      words: ["$X", "-it"],
      slots: [],
      isExact: false,
    });
  });

  it("fillingOf maps an at slot through a forward of all words at its position", () => {
    // `f "$@"` gives the callee's $2 from the caller's $2.
    expect(filled([forward(from(1))], at(2))).toEqual({ words: [], slots: [at(2)], isExact: true });
  });

  it("fillingOf maps a slot through an offset forward", () => {
    // `f x "${@:2}"` gives the callee's $3 from the caller's $3.
    expect(filled([word("x"), forward(from(2))], at(3))).toEqual({
      words: [],
      slots: [at(3)],
      isExact: true,
    });
  });

  it("fillingOf keeps the slot of a one-field forward", () => {
    expect(filled([forward(at(2), true)], at(1))).toEqual({
      words: [],
      slots: [at(2)],
      isExact: true,
    });
  });

  it("fillingOf gives the pieces past a forward of all words to a slot, not exact", () => {
    // bash: `f "$@" "$3"` gives f's $2 from the caller's $2, or from "$3" with one word.
    expect(filled([forward(from(1)), forward(at(3), true)], at(2))).toEqual({
      words: [],
      slots: [at(2), at(3)],
      isExact: false,
    });
  });

  it("fillingOf gives nothing to a slot before every piece", () => {
    expect(filled([word("a")], at(2))).toEqual({ words: [], slots: [], isExact: true });
  });
});
