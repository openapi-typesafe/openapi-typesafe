import { takesOptionValue } from "../manager-invocations.js";
import { END_OF_OPTIONS, type RunnerRule, type RunnerRules, withRule } from "../runner-rules.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import { ALL_WORDS, type ArgPiece, type ForwardPiece, isWholeForward } from "./caller-slots.js";

/**
 * The pieces a runner passes on of the pieces written after its script's name, by its rule
 * (runner-rules.ts). The words a caller gives in a forward are read later, by the same rule, at
 * the call that writes them: the forward keeps the rule in its slot (`ShiftedSlot.through`).
 */

const OPTION_PREFIX = "-";
const NPM = "npm";
/**
 * The most rules a slot keeps. It bounds the work only: a body has a state for each different
 * list of them (caller-pass.ts). Past it the forward gives any word, at no known place.
 */
const MAX_RULES = 3;

/** A piece that may give no field: the runner may drop it or read it as its own. */
const unproven = (piece: ArgPiece): ArgPiece => ({ ...piece, isOneField: false });

/** A forward whose words the runner reads by a rule, once the caller writes them. */
function ruledForward(piece: ForwardPiece, rule: RunnerRule): ArgPiece {
  const { slot } = piece;
  if (!isWholeForward(piece) || slot.kind !== "from") {
    return unproven(piece);
  }
  const through = withRule(slot.through ?? [], rule);
  return through.length > MAX_RULES
    ? { ...piece, slot: ALL_WORDS, isOpen: true }
    : { ...piece, slot: { ...slot, through } };
}

/** Whether a written piece is a literal word the tool sees as the runner does. */
const isLiteral = (piece: ArgPiece): piece is Extract<ArgPiece, { kind: "written" }> =>
  piece.kind === "written" && piece.isOneField && !expandsWord(piece.value);

const isLiteralAt = (pieces: readonly ArgPiece[], at: number): boolean =>
  pieces[at] !== undefined && isLiteral(pieces[at]);

/** How a rule reads one literal word before the end of the runner's options. */
type LiteralRead = "pass" | "drop" | "drop-with-value";

/** What a rule makes of a literal word that stands before the first `--` (runner-rules.ts). */
function readBeforeEnd(rule: RunnerRule, value: string): LiteralRead {
  switch (rule) {
    case "maybe-end":
      return "pass";
    case "after-end":
      return "drop";
    case "npm":
      if (!value.startsWith(OPTION_PREFIX)) {
        return "pass";
      }
      return takesOptionValue(NPM, value) ? "drop-with-value" : "drop";
  }
}

/** The pieces a runner passes on of `pieces` (above). */
export function throughRunner(pieces: readonly ArgPiece[], rule: RunnerRule): ArgPiece[] {
  const passed: ArgPiece[] = [];
  // Whether a word the tool does not see may already be the `--`.
  let isMaybeEnded = false;
  for (let at = 0; at < pieces.length; at += 1) {
    const piece = pieces[at] as ArgPiece;
    if (!isLiteral(piece)) {
      passed.push(piece.kind === "forward" ? ruledForward(piece, rule) : unproven(piece));
      isMaybeEnded = true;
    } else if (piece.value === END_OF_OPTIONS) {
      const isKept = isMaybeEnded || rule === "maybe-end";
      return [...passed, ...(isKept ? [unproven(piece)] : []), ...pieces.slice(at + 1)];
    } else {
      const read = readBeforeEnd(rule, piece.value);
      if (read === "pass" || isMaybeEnded) {
        passed.push(read === "pass" ? piece : unproven(piece));
      } else if (read === "drop-with-value" && isLiteralAt(pieces, at + 1)) {
        at += 1;
      }
    }
  }
  return passed;
}

/** The pieces that several runners pass on, one after another. */
export const throughRunners = (pieces: readonly ArgPiece[], rules: RunnerRules) =>
  rules.reduce<readonly ArgPiece[]>(throughRunner, pieces);
