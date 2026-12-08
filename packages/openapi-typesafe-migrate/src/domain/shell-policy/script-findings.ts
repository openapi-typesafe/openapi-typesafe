import { shellAppends } from "../appended-assignments.js";
import {
  type AppendedValue,
  type Finding,
  type Locate,
  programArgumentFindings,
  programPlace,
} from "../argument-findings.js";
import {
  inlineCodeFindings,
  packageFindings,
  type ShellTextFindings,
  textFindings,
} from "../command-migration.js";
import { commandRoles, type PackageWord } from "../command-roles.js";
import type { FileVariables, VariableProgramUse } from "../file-variables.js";
import { inlineCode } from "../inline-code.js";
import { namesOriginalPackage } from "../package-names.js";
import { argumentAssignments, holdsCommandLine, shellAssignments } from "../shell-assignments.js";
import type { InvocationReads } from "../shell-invocations/data-flow.js";
import { findInvocations, type Invocation } from "../shell-invocations/invocation-finder.js";
import { holdingWords, isWrittenLine } from "../shell-invocations/nested-scripts.js";
import { setsXpgEcho } from "../shell-invocations/producer-texts.js";
import { rereadUnread } from "../shell-invocations/unread-lines.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { atomicProgramFindings, type IsWrittenAsIs, WRITTEN_AS_IS } from "./atomic-renames.js";
import { decide, decideValue } from "./decide.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import {
  expandedName,
  heldPathFindings,
  programPathFindings,
  variableUseFindings,
  withHeld,
} from "./held-path-uses.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import { composedDecision, policyWord } from "./program-decisions.js";
import { type ReadCommands, textVariables } from "./script-variables.js";
import { type PathContext, type ProgramFolders, pathContext } from "./search-path.js";
import { aliasFindings, callerFindings } from "./shell-callers.js";
import type { PriorShell, SourceSite } from "./shell-effects.js";
import { sourceNamedFinding } from "./step-words.js";
import { generatorArgumentFindings } from "./unknown-flag-words.js";
import { dataFindings, unreadFindings, withoutWrittenEdits } from "./unread-findings.js";
import { wrappedDecision, wrappedProgramWords } from "./wrapped-programs.js";
import { anchoredFindings, freshFindings, writerFindings } from "./written-findings.js";

/**
 * The findings of a shell text through the parser, the InvocationFinder and the policy of
 * ADR-048: each simple command's program and words get the policy's decision, the packages of an
 * install and the flags after the generator are found by their roles, and text that is not read
 * gets a step where it names an original package.
 */

/** What the findings of a command are read with: places, variables, and the Source's pieces. */
interface CommandContext {
  readonly locate: Locate;
  readonly variables: FileVariables;
  readonly isWrittenAsIs: IsWrittenAsIs;
  readonly path: PathContext;
  /** Whether the shell expands brace lists (`-{x,it}`): bash does, a POSIX `sh` does not. */
  readonly isBraceShell: boolean;
}

/** The findings of the program of a command and of the flags after it, atomic. */
function programFindings(invocation: Invocation, context: CommandContext) {
  const { locate, variables, isWrittenAsIs } = context;
  const { words } = invocation;
  const index = commandRoles(words).program;
  const code = inlineCode(words);
  if (index === undefined || code !== undefined) {
    return code === undefined ? [] : inlineCodeFindings(code, locate);
  }
  const program = words[index] as ShellWord;
  const decision = composedDecision(policyWord(invocation, index), variables);
  const variable = variables.programAt(program);
  const pathStep = programPathFindings(invocation, index, { decision, variable }, context);
  if (pathStep !== undefined) {
    return pathStep;
  }
  const found = decisionFinding(decision, program, locate);
  if (decision.kind !== "rename" && (variable === undefined || variable.program === "other")) {
    return found;
  }
  // Never a rename across a hole: a step, unless the policy gave one (`pkg@${{ matrix.v }}`).
  const isHoleStep = variable?.isHoleValue === true && found.length === 0;
  const holeStep = isHoleStep ? decisionFinding(OLD_NAME_STEP, program, locate) : [];
  const place = programPlace(program, variable);
  const flags = generatorArgumentFindings(words.slice(index + 1), place, locate, context);
  const atomic = atomicProgramFindings([...found, ...holeStep], flags, isWrittenAsIs);
  return variable === undefined
    ? atomic
    : variableUseFindings(atomic, expandedName(variable.written));
}

/** The index of the generator in an invocation that runs it by name, as the policy decides. */
function generatorIndex(invocation: Invocation): number | undefined {
  const index = commandRoles(invocation.words).program;
  const isGenerator =
    index !== undefined && decide(policyWord(invocation, index), "program").kind === "rename";
  return isGenerator ? index : undefined;
}

const runsGenerator = (invocation: Invocation): boolean => generatorIndex(invocation) !== undefined;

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
  const wrapped = isWrittenLine(invocation.heldBy) ? new Set() : wrappedProgramWords(words);
  return words.flatMap((word, index) => {
    if (handled.has(word.start) || skipped.has(word)) {
      return [];
    }
    const policy = policyWord(invocation, index);
    const head = values.get(word);
    const asWord = wrapped.has(word) ? wrappedDecision(policy) : decide(policy, "argument");
    const decision =
      asWord.kind === "ignore" && head !== undefined
        ? decideValue(policy, policy.lexed.span.start + head)
        : asWord;
    return decisionFinding(decision, word, locate);
  });
}

/**
 * The findings of a package argument (`npm install x`). A hole that a value the tool knows fills
 * (`npm install ${{ matrix.pkg }}`) gets a step when a value names an original package: the
 * value is shared data, so it is never edited.
 */
function packageWordFindings(word: PackageWord, locate: Locate, variables: FileVariables) {
  const found = packageFindings(word, locate);
  const texts = found.length === 0 ? variables.holeValuesAt?.(word.word) : undefined;
  return texts?.some(namesOriginalPackage) === true
    ? decisionFinding(OLD_NAME_STEP, word.word, locate)
    : found;
}

/** A rename in a command that a variable's value holds, which rewrites that value's text. */
function inValueOf(finding: Finding, name: string): Finding {
  const { change } = finding;
  const isRename = change?.kind === "command-renamed" || change?.kind === "flag-renamed";
  return isRename ? { ...finding, change: { ...change, inValueOf: name } } : finding;
}

/** The findings of one simple command. */
function invocationFindings(invocation: Invocation, context: CommandContext) {
  const { locate, variables } = context;
  const roles = commandRoles(invocation.words);
  const found = [
    ...roles.packages.flatMap((word) => packageWordFindings(word, locate, variables)),
    ...programFindings(invocation, context),
  ];
  const handled = new Set(found.map((finding) => finding.offset));
  const all = [...found, ...otherWordFindings(invocation, handled, locate)];
  const holder = invocation.heldBy?.find((name) => name !== "");
  return holder === undefined
    ? all
    : all.map((finding) => withHeld(inValueOf(finding, holder), { role: "value", name: holder }));
}

/**
 * The flags of text appended to a variable's value, as arguments of the program the value runs.
 * Its words that name an original package get steps as the words of its command do.
 */
function appendedFlagFindings(value: AppendedValue, locate: Locate, variables: FileVariables) {
  const { words, program } = value;
  const place = { offset: words[0]?.start ?? 0, use: program };
  return program.program === "other"
    ? []
    : programArgumentFindings(words, place, locate, variables);
}

/**
 * What a front-end knows about a shell text it found in a file (ADR-048): the spans that its
 * tool fills before the shell reads the text (holes), the variables the file sets, and, for text
 * that the file appends to a variable's value (`gen + " -it"` of a justfile), the program that
 * the words of its first command are arguments of. A script file has none of them.
 */
export interface ScriptContext extends InvocationReads {
  readonly holes?: readonly Span[];
  readonly variables?: FileVariables;
  /** The variables the file's tool fills the holes with, which no set of the shell reaches. */
  readonly filled?: FileVariables | undefined;
  readonly appendedTo?: VariableProgramUse;
  /** Whether the Source writes a span of the text as it is (atomic-renames.ts); all by default. */
  readonly isWrittenAsIs?: IsWrittenAsIs;
  /** Whether the shell expands brace lists; bash, which expands them, by default. */
  readonly isBraceShell?: boolean;
  /** The project files the text may source, and its folders; none are read without it. */
  readonly sourced?: SourceSite;
  /** What the earlier texts of the text's shell leave at its start (the items of a CI job). */
  readonly prior?: PriorShell;
  /** The project's files the shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
  /** The variable whose value the text is (`ENV GEN=…`, a CI `env`), run where it is used. */
  readonly holds?: string | undefined;
}

/** The findings of a shell text, and the files that run once it has run. */
export interface ScriptReading {
  readonly findings: readonly Finding[];
  readonly runFiles: readonly string[];
}

/** The first command as text appended to a value of the file, when the context says so. */
function outsideAppended(invocations: readonly Invocation[], context: ScriptContext) {
  const [first] = invocations;
  const { appendedTo } = context;
  return first === undefined || appendedTo === undefined
    ? []
    : [{ words: first.words, program: appendedTo }];
}

/** The findings of the commands of a text, with the variables they set. */
function commandFindings(read: ReadCommands, locate: Locate, context: ScriptContext): Finding[] {
  const { invocations } = read;
  const commands = invocations.map((invocation) => invocation.words);
  const variables = textVariables(read, context);
  const shell = shellAppends(commands, variables, PARSED_COMMAND_READER);
  const outside = outsideAppended(invocations, context);
  const kept = new Set(shell.commands.filter((words) => words !== outside[0]?.words));
  const appended = [...outside, ...shell.appended].flatMap((value) =>
    appendedFlagFindings(value, locate, variables),
  );
  const flags = new Set(appended.map((finding) => finding.offset));
  const isWrittenAsIs = context.isWrittenAsIs ?? WRITTEN_AS_IS;
  const path = pathContext(context, invocations);
  const isBraceShell = context.isBraceShell !== false;
  // The command of appended text has no program of its own: only its words are decided.
  return [
    ...aliasFindings(invocations, runsGenerator, locate),
    ...callerFindings(invocations, generatorIndex, locate),
    ...invocations.flatMap((invocation) =>
      kept.has(invocation.words)
        ? invocationFindings(invocation, { locate, variables, isWrittenAsIs, path, isBraceShell })
        : otherWordFindings(invocation, flags, locate),
    ),
    ...appended,
  ];
}

/**
 * The steps of commands that bash does not run: each word that the policy would rename gets a
 * step instead, at the whole word; a renamed flag needs none beside its program's step.
 */
function unrunFindings(found: ReadCommands, locate: Locate, context: ScriptContext): Finding[] {
  const words = found.invocations.flatMap((invocation) => invocation.words);
  const { appendedTo: _appended, ...variables } = context;
  return commandFindings(found, locate, variables).flatMap((finding): Finding[] => {
    const { edit } = finding;
    if (edit === undefined) {
      return [finding];
    }
    const word = words.find(({ start, end }) => start <= edit.start && edit.end <= end);
    if (finding.change?.kind === "flag-renamed" || word === undefined) {
      return [];
    }
    const location = locate(word.start);
    const manualStep = { kind: "old-name-in-command", location, word: word.raw } as const;
    return [{ offset: word.start, manualStep, wordSpan: { start: word.start, end: word.end } }];
  });
}

/** The findings of a shell text, each step naming its word by the Source. */
export const scriptStepFindings = (
  text: string,
  locate: Locate,
  context: ScriptContext = {},
): Finding[] => [...scriptReading(text, locate, context).findings];

/** The findings of a shell text and the files that run once it has run. */
export function scriptReading(
  text: string,
  locate: Locate,
  context: ScriptContext = {},
): ScriptReading {
  const first = findInvocations(text, context.holes, context);
  const reread = rereadUnread(first.unread, setsXpgEcho(text));
  const writers = [...first.writers, ...reread.writers];
  const found = [
    ...withoutWrittenEdits(commandFindings(first, locate, context), first.config, text),
    ...unrunFindings(reread, locate, context),
    ...unreadFindings(reread.unread, locate, text),
  ];
  // The texts that reach a second shell are code the tool reads as unread text: each of their
  // words that names an old package gets a step, unless a finding names its Source word already.
  const place = { locate, source: text };
  const filled = unreadFindings([...first.filled, ...reread.filled], locate, text);
  const anchors = [...first.anchors, ...reread.anchors];
  const written = [...anchoredFindings(filled, anchors, place), ...writerFindings(writers, place)];
  const decided = [...found, ...freshFindings(found, written)];
  // Data that reaches no known shell is the safe fallback: steps that nothing decided yet.
  const data = dataFindings([...first.data, ...reread.data], locate, text);
  const fallback = freshFindings(decided, anchoredFindings(data, anchors, place));
  const { holds } = context;
  const named = [...decided, ...fallback].map((finding) => sourceNamedFinding(finding, text));
  const findings =
    holds === undefined
      ? named
      : named.map((finding) => withHeld(finding, { role: "value", name: holds }));
  return { findings, runFiles: first.runFiles };
}

/** What to migrate in a shell text, through the parser and the policy; `locate` names places. */
export const scriptFindings = (
  text: string,
  locate: Locate,
  context: ScriptContext = {},
): ShellTextFindings =>
  textFindings(heldPathFindings(scriptStepFindings(text, locate, context), text), text);
