import { pushTo } from "./list-append.js";
import type { PythonToken } from "./python-tokens.js";
import { wordCounts } from "./word-counts.js";

/**
 * Whether a Python file uses nothing of the result of a call but whether it is there: the call is
 * a statement, or a condition is proven to test it, itself or by a name of which each place in the
 * file, a string too, is such a test.
 */

/** The words that start a condition. */
const CONDITIONS: ReadonlySet<string> = new Set(["if", "elif", "while", "assert"]);
const NOT = "not";
/** The words that join conditions; anywhere else they choose a value. */
const JOINTS: ReadonlySet<string> = new Set(["and", "or"]);
const COMPARISONS: ReadonlySet<string> = new Set(["is", "==", "!="]);
/** What may stand after a value that a condition tests. */
const TEST_ENDS: ReadonlySet<string> = new Set([":", "else", ...JOINTS]);
const CONDITION_ENDS: ReadonlySet<string> = new Set([":", "else", ","]);
/** The words that start a block with no more words before its colon. */
const BLOCKS: ReadonlySet<string> = new Set(["try", "else", "finally"]);
const SUCCESS_MEMBER = "returncode";

export class PythonResults {
  private readonly tokens: readonly PythonToken[];
  private readonly places = new Map<string, number[]>();
  private readonly known = new Map<string, boolean>();
  private readonly words: ReadonlyMap<string, number>;
  /** The tokens of the conditions themselves, not of a bracket in one. */
  private readonly inConditions = new Set<number>();

  constructor(tokens: readonly PythonToken[], text: string) {
    this.tokens = tokens;
    this.words = wordCounts(text);
    let condition = Number.NaN;
    for (const [index, { kind, text: written, depth }] of tokens.entries()) {
      const isEnd = kind === "break" || (depth === condition && CONDITION_ENDS.has(written));
      condition = isEnd || depth < condition ? Number.NaN : condition;
      condition = CONDITIONS.has(written) ? depth : condition;
      // The brackets around a whole condition: `if (a and b):`.
      const isWhole = written === "(" && CONDITIONS.has(tokens[index - 1]?.text ?? "");
      condition = isWhole ? depth + 1 : condition;
      if (depth === condition) {
        this.inConditions.add(index);
      }
      if (kind === "name") {
        pushTo(this.places, written, index);
      }
    }
  }

  /** Whether the file only tests the call from the token `start` to its bracket at `close`. */
  isTested(start: number, close: number): boolean {
    const [before, after] = [this.tokens[start - 1], this.tokens[close + 1]];
    const isEnd = after === undefined || after.kind === "break";
    const isBlock = before?.text === ":" && BLOCKS.has(this.tokens[start - 2]?.text ?? "");
    const isStatement = before === undefined || before.kind === "break" || isBlock;
    if (this.isCondition(start, close) || (isStatement && isEnd)) {
      return true;
    }
    const name = this.tokens[start - 2];
    const isHeld = before?.text === "=" && before.depth === 0 && isEnd && name?.kind === "name";
    const isOnly = this.tokens[start - 3]?.kind !== "sign";
    return isHeld && isOnly && this.isOnlyTested(name.text, start - 2);
  }

  /** Whether a condition tests the value from the token `start` to the one at `end`. */
  private isCondition(start: number, end: number): boolean {
    const [before, next] = [this.tokens[start - 1]?.text ?? "", this.tokens[end + 1]];
    const after = next?.text ?? "";
    if (
      COMPARISONS.has(after) ||
      (after === "." && this.tokens[end + 2]?.text === SUCCESS_MEMBER)
    ) {
      return true;
    }
    const isIn = this.inConditions.has(start);
    const closed = isIn && after === ")" ? (this.tokens[end + 2]?.text ?? "") : after;
    const isEnd = TEST_ENDS.has(closed) || next === undefined || next.kind === "break";
    if (before === NOT) {
      return isEnd || after === ")";
    }
    const isBool = before === "(" && after === ")" && this.tokens[start - 2]?.text === "bool";
    const isPart = isIn && (before === "(" || JOINTS.has(before));
    return isBool || (isEnd && (CONDITIONS.has(before) || isPart));
  }

  /** Whether each place of a name but the one that sets it is a condition. */
  private isOnlyTested(name: string, at: number): boolean {
    const places = this.places.get(name) ?? [];
    const isTested =
      this.known.get(name) ??
      (places.length > 1 &&
        this.words.get(name) === places.length &&
        places.every((index) => index === at || this.isCondition(index, index)));
    this.known.set(name, isTested);
    return isTested;
  }
}
