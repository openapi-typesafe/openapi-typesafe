import {
  ALL_WORDS,
  type ArgPiece,
  type AskedSlot,
  isNamedSlot,
  type NamedSlot,
  type Slot,
} from "./caller-slots.js";
import { callSite, type ReachedSite } from "./caller-summary.js";
import type { GraphCall, NamedParameter } from "./graph-calls.js";
import { fillingOf, type SlotFilling } from "./slot-filling.js";

/**
 * What a call gives a slot of its callee (docs/architecture/migrate-call-graph.md, "Just
 * front-end"). A position is filled by the call's words (caller-slots.ts). A name is filled by
 * what the call sets it to, by the position it stands for in the callee, or, where the callee
 * runs with the caller's own names, by the same name of the caller.
 */

const NOTHING: SlotFilling = { written: [], forwards: [], isExact: true };

/** The fillings of both: a slot that two may fill is not exact. */
const joined = (left: SlotFilling, right: SlotFilling): SlotFilling => ({
  written: [...left.written, ...right.written],
  forwards: [...left.forwards, ...right.forwards],
  isExact: false,
});

/** The same name of the caller, unchanged. */
const passedOn = (slot: NamedSlot): SlotFilling => ({
  ...NOTHING,
  forwards: [{ slot, isSplit: false }],
});

/** Whether the pieces are proven to give a word at `position`, so a default is not read. */
const isGiven = (pieces: readonly ArgPiece[], position: number): boolean =>
  pieces.length >= position && pieces.slice(0, position).every((piece) => piece.isOneField);

/** What a call gives a parameter: the words at its positions, or what its default reads. */
function parameterFilling(call: GraphCall, { slot, defaults }: NamedParameter): SlotFilling {
  const given = fillingOf(call.pieces, slot);
  return isGiven(call.pieces, slot.position)
    ? given
    : defaults.reduce((filling, one) => joined(filling, defaultFilling(call, one)), given);
}

/** What a call gives a slot that a default reads: an earlier parameter's position, a variable. */
const defaultFilling = (call: GraphCall, slot: Slot): SlotFilling =>
  isNamedSlot(slot) ? variableFilling(call, slot) : fillingOf(call.pieces, slot);

/** What a call gives a variable of the callee's file: its own setting comes first. */
function variableFilling({ names }: GraphCall, slot: NamedSlot): SlotFilling {
  const set = names?.variables?.get(slot.name);
  if (set !== undefined) {
    return fillingOf(set, ALL_WORDS);
  }
  return names?.passes === undefined ? NOTHING : passedOn(slot);
}

/** What a call gives a slot of its callee (above). */
export function callFilling(call: GraphCall, slot: Slot): SlotFilling {
  const { names } = call;
  if (!isNamedSlot(slot)) {
    const isRead = names?.parameters === undefined || names.isPositional === true;
    return isRead ? fillingOf(call.pieces, slot) : NOTHING;
  }
  if (slot.kind === "variable") {
    return variableFilling(call, slot);
  }
  const parameter = names?.parameters?.get(slot.name);
  if (parameter !== undefined) {
    return parameterFilling(call, parameter);
  }
  return names?.passes === "all" ? passedOn(slot) : NOTHING;
}

/**
 * The site of a call whose written words fill a slot: a word whose literal parts rule out a flag
 * (`"$d/a.json"`) gives none the tool does not see (flag-places.ts).
 */
export function filledSite(call: GraphCall, filling: SlotFilling, asked: AskedSlot): ReachedSite {
  const values = filling.written.flatMap((piece) => (piece.isFlagRuledOut ? [] : [piece.value]));
  const words = filling.written.flatMap((piece) => (piece.word === undefined ? [] : [piece.word]));
  return callSite(call, values, { words, isFlagPlace: asked.isFlagPlace });
}
