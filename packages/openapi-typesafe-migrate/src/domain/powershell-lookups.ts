/**
 * How PowerShell looks a program up (`Get-Command npx`), and where only its success is used.
 */

/** What tests the command after it: a condition, or a cast to a yes or no. */
export const TESTED_RE = /(?:if[ \t]*\(|\[bool\])(?:[ \t(!]|-not\b|\$null[ \t]+-(?:ne|eq)\b)*/iy;
/** What drops the result of a command, so that only its success counts. */
export const DROPPED_RE = /\|[ \t]*Out-Null\b/iy;
/** The variable that a command is assigned to, right before the command. */
const TARGET_RE = /\$(\w+)[ \t]*=[ \t]*$/;
/** How far back a condition or an assignment before a value is looked for. */
const REACH = 80;
const TEST_BEFORE_RE = /\b(?:if|while)[ \t]*\([^()\n;]*$|-not[ \t]*\(?$|!$/i;
const TEST_AFTER_RE = /^[ \t]*(?:\)|-(?:and|or|eq|ne)\b)/i;

/** The variable that drops what it gets (`$null = …`). */
const DROPPING_NAME = "null";
const ASSIGNED_RE = /^[ \t]*=/;
const VARIABLE_RE = /\$\{?(\w+)/g;

/** The variables of a script that only conditions read. */
export class TestedVariables {
  private readonly known = new Map<string, boolean>();
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** Whether the command at an offset is assigned to a variable that only conditions read. */
  hold(at: number): boolean {
    const name = TARGET_RE.exec(this.text.slice(Math.max(0, at - REACH), at))?.[1]?.toLowerCase();
    if (name === undefined) {
      return false;
    }
    const isTested = this.known.get(name) ?? (name === DROPPING_NAME || this.isOnlyTested(name));
    this.known.set(name, isTested);
    return isTested;
  }

  private isOnlyTested(name: string): boolean {
    const uses = [...this.text.matchAll(VARIABLE_RE)].flatMap(({ index, 0: raw, 1: used }) => {
      const before = this.text.slice(Math.max(0, index - REACH), index);
      const after = this.text.slice(index + raw.length, index + raw.length + REACH);
      const isUse = used?.toLowerCase() === name && !ASSIGNED_RE.test(after);
      return isUse ? [TEST_BEFORE_RE.test(before) && TEST_AFTER_RE.test(after)] : [];
    });
    return uses.length > 0 && uses.every((isTest) => isTest);
  }
}

export const POWERSHELL_LOOKUPS: ReadonlySet<string> = new Set(["get-command", "gcm", "where.exe"]);
