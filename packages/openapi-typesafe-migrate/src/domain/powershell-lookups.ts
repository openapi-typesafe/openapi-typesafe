import { wordCounts } from "./word-counts.js";

/**
 * How PowerShell looks a program up (`Get-Command npx`), and where only its success is used.
 */

/** What tests the command after it: a condition, or a cast to a yes or no. */
export const TESTED_RE = /(?:if[ \t]*\(|\[bool\])(?:[ \t(!]|-not\b|\$null[ \t]+-(?:ne|eq)\b)*/iy;
/** What drops the result of a command, so that only its success counts. */
const DROPPED_RE = /\|[ \t]*Out-Null\b/iy;
/** The one variable that a command is assigned to, right before the command. */
const TARGET_RE = /(?<!=[ \t]{0,9})\$(\w+)[ \t]*=[ \t]*$/;
/** How far back a condition or an assignment before a value is looked for. */
const REACH = 80;
/** A variable that a condition tests: only whether it holds something counts. */
const TESTED_NAME_RE =
  /(?:\b(?:elseif|if|while)|-(?:not|and|or|eq|ne)|!)[ (]*\$(\w+)(?= *(?:\)|-(?:and|or|eq|ne)))/gi;

/** The variable that drops what it gets (`$null = …`). */
const DROPPING_NAME = "null";

/** The variables of a script that only conditions read. */
export class TestedVariables {
  private readonly tests: ReadonlyMap<string, number>;
  private readonly words: ReadonlyMap<string, number>;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
    const small = text.toLowerCase();
    this.words = wordCounts(small);
    this.tests = wordCounts([...small.matchAll(TESTED_NAME_RE)].map(([, name]) => name).join(" "));
  }

  /** Whether a command drops its result or gives it to a variable that only conditions read. */
  hold(start: number, end: number): boolean {
    const before = this.text.slice(Math.max(0, start - REACH), start);
    const name = TARGET_RE.exec(before)?.[1]?.toLowerCase() ?? "";
    DROPPED_RE.lastIndex = end;
    const tests = this.tests.get(name) ?? 0;
    // The one place that is left is the assignment.
    const isOnlyTested = tests > 0 && this.words.get(name) === tests + 1;
    return DROPPED_RE.test(this.text) || name === DROPPING_NAME || isOnlyTested;
  }
}

export const POWERSHELL_LOOKUPS: ReadonlySet<string> = new Set(["get-command", "gcm", "where.exe"]);
