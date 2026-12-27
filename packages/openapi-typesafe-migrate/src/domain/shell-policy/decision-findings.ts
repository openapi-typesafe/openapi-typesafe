import type { Finding, Locate } from "../argument-findings.js";
import { assertNever } from "../assert-never.js";
import type { ManualStep } from "../migration-findings.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Decision, StepKind } from "./decide.js";

/** The findings that the policy's decisions on words give: an edit, a step, or nothing. */

const OLD_NAME_KIND: StepKind = "old-name-in-command";

/** The step on a word that names an old package where the tool cannot tell what runs it. */
export const OLD_NAME_STEP: Decision = { kind: "step", step: OLD_NAME_KIND };

/**
 * The finding of a decision on a word. A rename is no edit here: only proven-rename.ts renames a
 * command, with the proof its argv gives, so a rename decision that reaches this function (a
 * word the policy reads outside a program's argv) is the step of an old name, fail closed.
 */
export function decisionFinding(decision: Decision, word: ShellWord, locate: Locate): Finding[] {
  const offset = word.start;
  const location = locate(offset);
  if (decision.kind === "ignore") {
    return [];
  }
  const step = decision.kind === "rename" ? OLD_NAME_KIND : decision.step;
  // A step names the word by the Source from its first character to its last (ADR-048).
  const wordSpan = { start: word.start, end: word.end };
  return [{ offset, manualStep: stepOf(step, location, word), wordSpan }];
}

/** The manual step of a step decision on a word. */
function stepOf(step: StepKind, location: string, word: ShellWord): ManualStep {
  switch (step) {
    case "versioned-command":
      return { kind: step, location };
    case "old-package-file":
      return { kind: step, location, path: word.raw };
    case "old-name-in-command":
      return { kind: step, location, word: word.raw };
    default:
      return assertNever(step);
  }
}
