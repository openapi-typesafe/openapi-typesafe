import { pushTo } from "./list-append.js";
import type { PythonToken } from "./python-tokens.js";

/**
 * Whether a Python file uses nothing of the result of a call but whether it is there: the call is
 * a statement, or stands in a condition, itself or by a name that only conditions read.
 */

const TESTS_BEFORE: ReadonlySet<string> = new Set(["if", "elif", "while", "not", "and", "or"]);
const TESTS_AFTER: ReadonlySet<string> = new Set(["is", "==", "!="]);
/** What may stand after a value that a condition tests. */
const TEST_ENDS: ReadonlySet<string> = new Set([":", ")", "and", "or", ...TESTS_AFTER]);
/** The words that start a block with no more words before its colon. */
const BLOCKS: ReadonlySet<string> = new Set(["try", "else", "finally"]);
const SUCCESS_MEMBER = "returncode";

export class PythonResults {
  private readonly tokens: readonly PythonToken[];
  private readonly places = new Map<string, number[]>();
  private readonly known = new Map<string, boolean>();

  constructor(tokens: readonly PythonToken[]) {
    this.tokens = tokens;
    for (const [index, { kind, text }] of tokens.entries()) {
      if (kind === "name") {
        pushTo(this.places, text, index);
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
    const after = this.tokens[end + 1]?.text ?? "";
    const isSuccess = after === "." && this.tokens[end + 2]?.text === SUCCESS_MEMBER;
    const isAsked = TESTS_BEFORE.has(this.tokens[start - 1]?.text ?? "") && TEST_ENDS.has(after);
    return isSuccess || TESTS_AFTER.has(after) || isAsked;
  }

  /** Whether every other place of a name is a condition; a second value makes it none. */
  private isOnlyTested(name: string, at: number): boolean {
    const uses = (this.places.get(name) ?? []).filter((index) => index !== at);
    const isTested =
      this.known.get(name) ??
      (uses.length > 0 && uses.every((index) => this.isCondition(index, index)));
    this.known.set(name, isTested);
    return isTested;
  }
}
