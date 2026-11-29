import { shellAppends } from "../appended-assignments.js";
import {
  appendedValueFindings,
  type Finding,
  type Locate,
  programArgumentFindings,
} from "../argument-findings.js";
import { assertNever } from "../assert-never.js";
import {
  inlineCodeFindings,
  packageFindings,
  type ShellTextFindings,
  textFindings,
} from "../command-migration.js";
import { commandRoles } from "../command-roles.js";
import { type FileVariables, NO_VARIABLES } from "../file-variables.js";
import { inlineCode } from "../inline-code.js";
import type { ManualStep } from "../migration-findings.js";
import { MIGRATED_GENERATOR_COMMAND } from "../package-names.js";
import { argumentAssignments, holdsCommandLine, shellAssignments } from "../shell-assignments.js";
import { findInvocations, type Invocation } from "../shell-invocations/invocation-finder.js";
import { holdingWords } from "../shell-invocations/nested-scripts.js";
import {
  withShellAssignments,
  withUnreadVariables,
  withWordExpansions,
} from "../shell-variables.js";
import type { ShellWord } from "../shell-word-parts.js";
import { wordSpanOf } from "../word-places.js";
import { writtenFinding } from "../written-step-words.js";
import { type Decision, decide, decideValue, type PolicyWord, type StepKind } from "./decide.js";
import { unreadFindings } from "./unread-findings.js";

/**
 * The findings of a shell text through the parser, the InvocationFinder and the policy of
 * ADR-048: each simple command's program and words get the policy's decision, the packages of an
 * install and the flags after the generator are found by their roles, and text that is not read
 * gets a step where it names an original package.
 */

/** The finding of a decision on a word. */
function decisionFinding(decision: Decision, word: ShellWord, locate: Locate): Finding[] {
  const offset = word.start;
  const location = locate(offset);
  if (decision.kind === "rename") {
    const edit = { ...decision.span, text: MIGRATED_GENERATOR_COMMAND };
    return [{ offset, edit, change: { kind: "command-renamed", location } }];
  }
  if (decision.kind === "ignore") {
    return [];
  }
  return [
    { offset, manualStep: stepOf(decision.step, location, word), wordSpan: wordSpanOf(word) },
  ];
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

const policyWord = (invocation: Invocation, index: number): PolicyWord => ({
  script: invocation.script,
  lexed: invocation.lexed[index] as PolicyWord["lexed"],
  word: invocation.words[index] as ShellWord,
});

/** The findings of the program of a command and of the flags after it. */
function programFindings(invocation: Invocation, locate: Locate, variables: FileVariables) {
  const { words } = invocation;
  const index = commandRoles(words).program;
  const code = inlineCode(words);
  if (index === undefined || code !== undefined) {
    return code === undefined ? [] : inlineCodeFindings(code, locate);
  }
  const program = words[index] as ShellWord;
  const decision = decide(policyWord(invocation, index), "program");
  const found = decisionFinding(decision, program, locate);
  const variable = variables.programAt(program);
  if (decision.kind !== "rename" && (variable === undefined || variable.program === "other")) {
    return found;
  }
  const place = { offset: program.start, use: variable };
  return [...found, ...programArgumentFindings(words.slice(index + 1), place, locate, variables)];
}

/** The words that no role reads and that the policy still decides on, with their decisions. */
function otherWordFindings(invocation: Invocation, handled: ReadonlySet<number>, locate: Locate) {
  const { words, script, lexed } = invocation;
  const skipped = new Set([
    ...shellAssignments(words).map(({ word }) => word),
    ...holdingWords(script, lexed, words).map(({ word }) => word),
  ]);
  const values = new Map(
    argumentAssignments(words)
      .filter((assignment) => !holdsCommandLine(assignment))
      .map(({ word, head }) => [word, head]),
  );
  return words.flatMap((word, index) => {
    if (handled.has(word.start) || skipped.has(word)) {
      return [];
    }
    const policy = policyWord(invocation, index);
    const head = values.get(word);
    const asWord = decide(policy, "argument");
    const decision =
      asWord.kind === "ignore" && head !== undefined
        ? decideValue(policy, policy.lexed.span.start + head)
        : asWord;
    return decisionFinding(decision, word, locate);
  });
}

/** The findings of one simple command. */
function invocationFindings(invocation: Invocation, locate: Locate, variables: FileVariables) {
  const roles = commandRoles(invocation.words);
  const found = [
    ...roles.packages.flatMap((word) => packageFindings(word, locate)),
    ...programFindings(invocation, locate, variables),
  ];
  const handled = new Set(found.map((finding) => finding.offset));
  return [...found, ...otherWordFindings(invocation, handled, locate)];
}

/** What to migrate in a shell text, through the parser and the policy; `locate` names places. */
export function scriptFindings(text: string, locate: Locate): ShellTextFindings {
  const { invocations, unread } = findInvocations(text);
  const commands = invocations.map((invocation) => invocation.words);
  const variables = withUnreadVariables(
    withWordExpansions(withShellAssignments(commands, NO_VARIABLES)),
  );
  const shell = shellAppends(commands, variables);
  const kept = new Set(shell.commands);
  const found = [
    ...invocations
      .filter((invocation) => kept.has(invocation.words))
      .flatMap((invocation) => invocationFindings(invocation, locate, variables)),
    ...shell.appended.flatMap((value) => appendedValueFindings(value, locate, variables)),
    ...unreadFindings(unread, locate),
  ];
  return textFindings(found.map((finding) => writtenFinding(finding, text)));
}
