import type { Finding, Locate } from "../argument-findings.js";
import { assertNever } from "../assert-never.js";
import type { ManualStep } from "../migration-findings.js";
import { MIGRATED_GENERATOR_COMMAND } from "../package-names.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Decision, StepKind } from "./decide.js";

/** The findings that the policy's decisions on words give: an edit, a step, or nothing. */

/** The step on a word that names an old package where the tool cannot tell what runs it. */
export const OLD_NAME_STEP: Decision = { kind: "step", step: "old-name-in-command" };

/** The finding of a decision on a word. */
export function decisionFinding(decision: Decision, word: ShellWord, locate: Locate): Finding[] {
  const offset = word.start;
  const location = locate(offset);
  if (decision.kind === "rename") {
    const edit = { ...decision.span, text: MIGRATED_GENERATOR_COMMAND };
    return [{ offset, edit, change: { kind: "command-renamed", location } }];
  }
  if (decision.kind === "ignore") {
    return [];
  }
  // A step names the word by the Source from its first character to its last (ADR-048).
  const wordSpan = { start: word.start, end: word.end };
  return [{ offset, manualStep: stepOf(decision.step, location, word), wordSpan }];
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
