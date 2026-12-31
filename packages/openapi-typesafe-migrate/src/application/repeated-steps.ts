import type { ManualStep } from "../domain/migration-findings.js";
import { manualStepMessage } from "./manual-step-messages.js";

/**
 * The steps of one file as the report prints them. Steps that differ in nothing but their line have
 * one cause and one advice, so they are one line of the report, which names each of their lines
 * (`a_test.go:801, 805, 823: …`, `lines 3, 9: …`). The log keeps a step for each line: a program
 * reads it.
 */

const LINE_SEPARATOR = ":";
const LINE_RE = /^\d+$/;

/** The line of a step, and the step without it, which is the same for steps with one advice. */
interface LinePlace {
  readonly line: string;
  readonly advice: string;
  /** The message of the step for all of `lines`. */
  readonly messageAt: (lines: readonly string[]) => string;
}

/** A step that gives its place as a line of a file (`ci.sh:3`), not as a key (`scripts.gen:3`). */
function locatedPlace(
  step: Extract<ManualStep, { location: string }>,
  files: ReadonlySet<string>,
): LinePlace | undefined {
  const at = step.location.lastIndexOf(LINE_SEPARATOR);
  const line = step.location.slice(at + 1);
  const file = step.location.slice(0, Math.max(at, 0));
  if (!files.has(file) || !LINE_RE.test(line)) {
    return undefined;
  }
  return {
    line,
    advice: JSON.stringify({ ...step, location: file }),
    messageAt: (lines) =>
      manualStepMessage({ ...step, location: `${file}${LINE_SEPARATOR}${lines.join(", ")}` }),
  };
}

/** A step of a source gives its line as a number, and its message starts with `line 3:`. */
function numberedPlace(step: Extract<ManualStep, { line: number }>): LinePlace {
  return {
    line: String(step.line),
    advice: JSON.stringify({ ...step, line: undefined }),
    messageAt: (lines) =>
      lines.length === 1
        ? manualStepMessage(step)
        : manualStepMessage(step).replace(`line ${step.line}:`, `lines ${lines.join(", ")}:`),
  };
}

function linePlace(step: ManualStep, files: ReadonlySet<string>): LinePlace | undefined {
  if ("location" in step) {
    return locatedPlace(step, files);
  }
  return "line" in step ? numberedPlace(step) : undefined;
}

/**
 * The messages of the steps of a file, one for those that differ only in their line. `files` are
 * the files of the report: only at one of them does a number after a colon name a line.
 */
export function manualStepMessages(
  steps: readonly ManualStep[],
  files: ReadonlySet<string>,
): string[] {
  const groups = new Map<string, { readonly place: LinePlace; readonly lines: Set<string> }>();
  const messages: (() => string)[] = [];
  for (const step of steps) {
    const place = linePlace(step, files);
    const known = place === undefined ? undefined : groups.get(place.advice);
    if (place === undefined) {
      messages.push(() => manualStepMessage(step));
    } else if (known === undefined) {
      const lines = new Set([place.line]);
      groups.set(place.advice, { place, lines });
      messages.push(() => place.messageAt([...lines]));
    } else {
      known.lines.add(place.line);
    }
  }
  return messages.map((message) => message());
}
