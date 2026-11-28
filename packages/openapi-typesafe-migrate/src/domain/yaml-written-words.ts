import type { Finding } from "./argument-findings.js";
import {
  commandWordFindingList,
  type Locate,
  type ShellTextFindings,
  textFindings,
} from "./command-migration.js";
import type { FileVariables } from "./file-variables.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import { writtenFinding } from "./written-step-words.js";

/**
 * The words of a YAML value as the file writes them. The value is read with each reference that
 * its tool replaces read as the variable it names, padded to the same length
 * (padded-references.ts), so the offsets of the read text are those of the written text.
 */

/** A value as the shell reads it and as it is written, with the same offsets. */
export interface ReadValue {
  readonly read: string;
  readonly written: string;
}

const PADDING = " ";

/**
 * A word of the read value as written: a reference that the file's tool replaces is read in
 * another form of the same length (`{{.GEN}}` as `$GEN` and blanks), so the word goes on to the
 * last written character over the blanks after it.
 */
function writtenWord({ read, written }: ReadValue, word: ShellWord): string {
  let blanks = word.end;
  while (read[blanks] === PADDING) {
    blanks += 1;
  }
  const covered = written.slice(word.end, blanks).trimEnd();
  return written.slice(word.start, word.end + covered.length);
}

/**
 * The findings with the variables they name as written: the shell read a reference that the
 * file's tool replaces (`<< parameters.gen >>`, `${{ env.GEN }}`) in another form.
 */
export function withWrittenWords(
  found: ShellTextFindings,
  commands: readonly ShellCommand[],
  value: ReadValue,
): ShellTextFindings {
  const words = new Map(commands.flat().map((word) => [word.raw, writtenWord(value, word)]));
  const manualSteps = found.manualSteps.map((step) =>
    "variable" in step ? { ...step, variable: words.get(step.variable) ?? step.variable } : step,
  );
  return { ...found, manualSteps };
}

/**
 * A finding whose word goes on over the blanks that pad a reference it ends with
 * (padded-references.ts): where the read text has a blank and the written text has not.
 */
function overPadding(finding: Finding, { read, written }: ReadValue): Finding {
  const { wordSpan } = finding;
  if (wordSpan === undefined || wordSpan.written !== undefined) {
    return finding;
  }
  let end = wordSpan.end;
  while (read[end] === PADDING && written[end] !== PADDING && end < written.length) {
    end += 1;
  }
  return { ...finding, wordSpan: { ...wordSpan, end } };
}

/**
 * The findings of commands read from a value whose read text has the offsets of its written text
 * (padded-references.ts): each step names its word as the file writes it.
 */
export function writtenFindings(
  commands: readonly ShellCommand[],
  locate: Locate,
  variables: FileVariables | undefined,
  value: ReadValue,
): ShellTextFindings {
  const found = commandWordFindingList(commands, locate, variables);
  return textFindings(
    found.map((finding) => writtenFinding(overPadding(finding, value), value.written)),
  );
}
