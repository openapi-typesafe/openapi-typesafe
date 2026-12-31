import { assertNever } from "../domain/assert-never.js";
import type { GuardedRunStep } from "../domain/guarded-run-step.js";
import { keptFlagsNote } from "./flag-step-messages.js";

/** The text of a command kept with another command of its body (round 29). */

const KEPT_NOTE = "openapi-typescript was kept, because the";
const TEST_NOTE =
  "decides whether it runs and names openapi-typescript in a way the tool cannot rename, so " +
  "every run and install of the generator in that body was kept with it";
const RUN_NOTE =
  "in the same body was kept, so the file tests of the generator there were kept with it";
const FIX_NOTE = "rename them together";

const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);

/** A word as written, in quotes unless it starts with one already. */
const quotedWord = (word: string): string => (QUOTES.has(word[0] ?? "") ? word : `"${word}"`);

/** Why the step's command was kept: its test, or a run of its body. */
function reasonText(step: GuardedRunStep): string {
  const word = quotedWord(step.testWord);
  switch (step.keptBy) {
    case "test":
      return `test at ${step.test} (${word}) ${TEST_NOTE}`;
    case "run":
      return `run at ${step.test} (${word}) ${RUN_NOTE}`;
    default:
      return assertNever(step.keptBy);
  }
}

/** The message of a guarded-run-kept step: why it was kept, and what was kept with it. */
export const guardedRunMessage = (step: GuardedRunStep): string =>
  `${step.location}: ${KEPT_NOTE} ${reasonText(step)} (${step.runs.join(", ")}): ` +
  `${FIX_NOTE}${keptFlagsNote(step.flags)}`;
