/**
 * Where the words of a `case` command are (POSIX 2.9.4.3), as far as the structure scan needs
 * them: the `)` that ends a pattern closes no `$(` or subshell around it. bash 3.2 got this
 * wrong inside `$(…)`, and so did the readers before ADR-048. Each code frame keeps a stack of
 * the `case` commands open in it, one state each.
 */

/** Where the scan is in one `case` command. */
export const CASE_STATE = {
  /** After `case`, before the word it matches. */
  SUBJECT: 0,
  /** After the word, before `in`. */
  IN: 1,
  /** Before a pattern list (after `in`, `;;`, `;&` or `;;&`); `esac` ends the command here. */
  PATTERN_START: 2,
  /** In a pattern list, before the `)` that ends it. */
  PATTERN: 3,
  /** In the commands of a clause; `esac` in a command's place ends the command. */
  BODY: 4,
} as const;

export type CaseState = (typeof CASE_STATE)[keyof typeof CASE_STATE];

const CASE = "case";
const ESAC = "esac";

/**
 * The states after a word ends. `plain` is the word when it is written without quotes or
 * expansions (a reserved word is only such a word), and `isCommandStart` whether it stands where
 * a command name can.
 */
export function afterWord(
  states: CaseState[],
  plain: string | undefined,
  isCommandStart: boolean,
): void {
  const top = states.at(-1);
  if (top === CASE_STATE.SUBJECT) {
    states[states.length - 1] = CASE_STATE.IN;
  } else if (top === CASE_STATE.IN) {
    // The word after the subject is `in` in every case that the shell runs.
    states[states.length - 1] = CASE_STATE.PATTERN_START;
  } else if (top === CASE_STATE.PATTERN_START) {
    if (plain === ESAC) {
      states.pop();
    } else {
      states[states.length - 1] = CASE_STATE.PATTERN;
    }
  } else if (top === CASE_STATE.BODY && isCommandStart && plain === ESAC) {
    states.pop();
  } else if (isCommandStart && plain === CASE && top !== CASE_STATE.PATTERN) {
    states.push(CASE_STATE.SUBJECT);
  }
}

/** Whether a `)` ends a pattern list here; if so the clause's commands start. */
export function endsPattern(states: CaseState[]): boolean {
  if (states.at(-1) !== CASE_STATE.PATTERN) {
    return false;
  }
  states[states.length - 1] = CASE_STATE.BODY;
  return true;
}

/** Whether a `(` opens a pattern list here (`(a|b) …`), which is no subshell. */
export const opensPattern = (states: readonly CaseState[]): boolean =>
  states.at(-1) === CASE_STATE.PATTERN_START;

/** After `;;`, `;&` or `;;&`: the next pattern list of the innermost `case` starts. */
export function endClause(states: CaseState[]): void {
  if (states.at(-1) === CASE_STATE.BODY) {
    states[states.length - 1] = CASE_STATE.PATTERN_START;
  }
}
