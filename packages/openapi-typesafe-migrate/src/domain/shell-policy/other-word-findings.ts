import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles, registryQueryData } from "../command-roles.js";
import { argumentAssignments, holdsCommandLine, shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import { holdingWords } from "../shell-invocations/nested-scripts.js";
import { isTextArgument, takesTextArguments } from "../shell-invocations/safe-programs.js";
import type { ShellWord } from "../shell-word-parts.js";
import { decide, decideValue } from "./decide.js";
import { decisionFinding } from "./decision-findings.js";
import { fileTestFinding, fileTestOperands } from "./file-tests.js";
import { policyWord } from "./program-decisions.js";
import type { IsWrittenAsIs } from "./proven-rename.js";
import { wrappedDecision, wrappedProgramWords } from "./wrapped-programs.js";

/**
 * The words of a command that no role (program, package, flag) reads, and the policy's decision
 * on each (ADR-048): an argument that names an old package gets a step, the operand of a file
 * test is decided by the path rule (file-tests.ts), and the text a writer writes is left.
 */

/** How the words of a command that no role reads are read: which are skipped, text, or tested. */
interface OtherWords {
  readonly skipped: ReadonlySet<ShellWord>;
  readonly values: ReadonlyMap<ShellWord, number>;
  readonly wrapped: ReadonlySet<ShellWord>;
  readonly tested: ReadonlySet<ShellWord>;
  readonly isText: (word: ShellWord, index: number) => boolean;
}

/** The reading of the words of a command that no role reads. */
function otherWords({ words, script, lexed }: Invocation): OtherWords {
  const skipped = new Set([
    ...shellAssignments(words).map(({ word }) => word),
    ...holdingWords(script, lexed, words).map(({ word }) => word),
  ]);
  const values = new Map(
    argumentAssignments(words)
      .filter((assignment) => !holdsCommandLine(assignment))
      .map(({ word, head }) => [word, head]),
  );
  const program = commandRoles(words).program;
  // The arguments of a program that runs none of them (`grep -r openapi-typescript src`) and
  // the prose an `echo` or `printf` writes are no command places (round 21); where that text
  // goes, a shell that runs it is found by the sink model, not here.
  const isData = program !== undefined && takesTextArguments(words, program);
  const textFrom = isData ? (program ?? 0) + 1 : (registryQueryData(words) ?? words.length);
  const isText = (word: ShellWord, index: number) =>
    index >= textFrom && isTextArgument(word.value);
  const tested = program === undefined ? new Set<ShellWord>() : fileTestOperands(words, program);
  return { skipped, values, wrapped: wrappedProgramWords(words), tested, isText };
}

/**
 * The words that no role reads and that the policy still decides on, with their decisions. The
 * operand of a file test is renamed only where the Source writes it as it is (`isWrittenAsIs`).
 */
export function otherWordFindings(
  invocation: Invocation,
  handled: ReadonlySet<number>,
  locate: Locate,
  isWrittenAsIs?: IsWrittenAsIs,
): Finding[] {
  const { skipped, values, wrapped, tested, isText } = otherWords(invocation);
  return invocation.words.flatMap((word, index) => {
    if (handled.has(word.start) || skipped.has(word)) {
      return [];
    }
    const policy = policyWord(invocation, index);
    if (tested.has(word)) {
      return fileTestFinding(policy, locate, isWrittenAsIs);
    }
    if (isText(word, index)) {
      return [];
    }
    const head = values.get(word);
    const asWord = wrapped.has(word) ? wrappedDecision(policy) : decide(policy, "argument");
    const decision =
      asWord.kind === "ignore" && head !== undefined
        ? decideValue(policy, policy.lexed.span.start + head)
        : asWord;
    return decisionFinding(decision, word, locate);
  });
}
