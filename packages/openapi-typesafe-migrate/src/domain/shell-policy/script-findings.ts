import { outsideAppended, shellAppends } from "../appended-assignments.js";
import {
  type AppendedValue,
  type Finding,
  type Locate,
  programArgumentFindings,
} from "../argument-findings.js";
import { ParameterCopies } from "../call-graph/parameter-copies.js";
import { packageFindings, type ShellTextFindings, textFindings } from "../command-migration.js";
import { commandRoles, type PackageWord } from "../command-roles.js";
import { type FileVariables, holeTextsOf, type VariableProgramUse } from "../file-variables.js";
import { namesOriginalPackage } from "../package-names.js";
import type { InvocationReads } from "../shell-invocations/data-flow.js";
import { findInvocations, type Invocation } from "../shell-invocations/invocation-finder.js";
import { setsXpgEcho } from "../shell-invocations/producer-texts.js";
import { rereadUnread } from "../shell-invocations/unread-lines.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { callerGroupFindings } from "./caller-groups.js";
import { decide } from "./decide.js";
import { decisionFinding, OLD_NAME_STEP } from "./decision-findings.js";
import type { GeneratorRun } from "./generator-run.js";
import type { CallerScript } from "./graph-caller-steps.js";
import { guardedGroupFindings } from "./guarded-groups.js";
import { heldPathFindings, withHeld } from "./held-path-uses.js";
import { otherWordFindings } from "./other-word-findings.js";
import { PARSED_COMMAND_READER } from "./parsed-commands.js";
import { isPinnedLaunch, withPinnedProgram } from "./pinned-launches.js";
import { policyWord } from "./program-decisions.js";
import { type CommandContext, programFindings } from "./program-findings.js";
import { type IsWrittenAsIs, isOnlyRefusal, WRITTEN_AS_IS } from "./proven-rename.js";
import { type ReadCommands, textVariables } from "./script-variables.js";
import { type ProgramFolders, pathContext } from "./search-path.js";
import { callerFindings } from "./shell-callers.js";
import type { PriorShell, SourceSite } from "./shell-effects.js";
import { sourceNamedFinding } from "./step-words.js";
import { dataFindings, unreadFindings, withoutWrittenEdits } from "./unread-findings.js";
import { anchoredFindings, freshFindings, writerFindings } from "./written-findings.js";

/**
 * The findings of a shell text through the parser, the InvocationFinder and the policy of
 * ADR-048: each simple command's program and words get the policy's decision, the packages of an
 * install and the flags after the generator are found by their roles, and text that is not read
 * gets a step where it names an original package.
 */

/** The index of the generator in an invocation that runs it by name, as the policy decides. */
function generatorIndex(invocation: Invocation): number | undefined {
  const index = commandRoles(invocation.words).program;
  const isGenerator =
    index !== undefined && decide(policyWord(invocation, index), "program").kind === "rename";
  return isGenerator ? index : undefined;
}

/**
 * Whether a variable's values in the file name the generator: the tool renames it there, so the
 * words of callers it does not see may meet the new name with an old flag.
 */
function valuesNameGenerator(variables: FileVariables, word: ShellWord): boolean {
  const reference = variables.referenceAt(word);
  const values =
    reference === undefined ? [] : [reference.value, ...(reference.alternatives ?? [])];
  return values.some(namesOriginalPackage);
}

/**
 * The run of the generator in an invocation, also where its program is a variable that may run
 * it (`run() { npx $GEN "$@"; }`): the callers' words reach the generator there too. It is known
 * where every definition runs it, or where one the file writes names it. A variable whose values
 * come from the run alone (`"$PROTOC"` from the environment, `$(which x)`, `$(MAKE)`) is renamed
 * nowhere, so words the tool does not see need no step there (flag-places.ts).
 */
const generatorRunWith =
  (variables: FileVariables) =>
  (invocation: Invocation): GeneratorRun | undefined => {
    const index = commandRoles(invocation.words).program;
    const word = invocation.words[index ?? -1];
    const use = word === undefined ? undefined : variables.programAt(word);
    if (index !== undefined && word !== undefined && use !== undefined && use.program !== "other") {
      const isKnown = use.program === "generator" || valuesNameGenerator(variables, word);
      return { program: index, isKnown };
    }
    const named = generatorIndex(invocation);
    return named === undefined ? undefined : { program: named, isKnown: true };
  };

/**
 * The findings of a package argument (`npm install x`). A hole that a value the tool knows fills
 * (`npm install ${{ matrix.pkg }}`) gets a step when a value names an original package: the
 * value is shared data, so it is never edited.
 */
function packageWordFindings(word: PackageWord, locate: Locate, variables: FileVariables) {
  const found = packageFindings(word, locate);
  const texts = found.length === 0 ? holeTextsOf(variables.holeAt?.(word.word)) : undefined;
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
  const packages = roles.packages.flatMap((word) => packageWordFindings(word, locate, variables));
  const program = roles.program === undefined ? undefined : invocation.words[roles.program];
  const isPinned = program !== undefined && isPinnedLaunch(packages);
  const found = [...packages, ...programFindings(invocation, context)];
  // A refusal alone is no finding of its word: an old name there still gets its own decision.
  const handled = new Set(
    found.filter((finding) => !isOnlyRefusal(finding)).map((finding) => finding.offset),
  );
  // The words of a pinned launch are that version's: the package's step names them all.
  const all = isPinned
    ? withPinnedProgram(packages, {
        program,
        lastLocation: locate((invocation.words.at(-1) ?? program).start),
      })
    : [...found, ...otherWordFindings(invocation, handled, locate, context.isWrittenAsIs)];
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
  /** Whether the Source writes a span of the text as it is (proven-rename.ts); all by default. */
  readonly isWrittenAsIs?: IsWrittenAsIs;
  /** Whether the shell expands brace lists; bash, which expands them, by default. */
  readonly isBraceShell?: boolean;
  /** The project files the text may source, and its folders; none are read without it. */
  readonly sourced?: SourceSite | undefined;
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

/** What the call graph reads of a text besides its commands. */
const callerReading = (read: ReadCommands) => ({
  loopVariables: read.loopVariables,
  holeScopes: read.holeScopes,
  fedScripts: read.fedScripts ?? [],
});

/** The copies of each text, read once (parameter-copies.ts), the first time a command asks. */
const COPIES = new WeakMap<ReadCommands, ParameterCopies>();

/** Whether a word is one exact slot through a copy of a parameter, by the one copy reading. */
function copiedSlots(read: ReadCommands): (invocation: Invocation, index: number) => boolean {
  return (invocation, index) => {
    const copies = COPIES.get(read) ?? new ParameterCopies(read);
    COPIES.set(read, copies);
    const reading = copies.readWord(invocation, index);
    return reading.kind === "slot" && reading.isCopy === true;
  };
}

/** The findings of the commands of a text, with the variables they set. */
function commandFindings(read: ReadCommands, locate: Locate, context: ScriptContext): Finding[] {
  const { invocations } = read;
  const commands = invocations.map((invocation) => invocation.words);
  const variables = textVariables(read, context);
  const shell = shellAppends(commands, variables, PARSED_COMMAND_READER);
  const outside = outsideAppended(commands, context.appendedTo);
  const kept = new Set(shell.commands.filter((words) => words !== outside[0]?.words));
  const appended = [...outside, ...shell.appended].flatMap((value) =>
    appendedFlagFindings(value, locate, variables),
  );
  const flags = new Set(appended.map((finding) => finding.offset));
  const isWrittenAsIs = context.isWrittenAsIs ?? WRITTEN_AS_IS;
  const path = pathContext(context, invocations);
  const isBraceShell = context.isBraceShell !== false;
  const base = { locate, variables, isWrittenAsIs, path, isBraceShell };
  // The command of appended text has no program of its own: only its words are decided.
  const own = new Map(
    invocations.map((invocation) => [
      invocation,
      kept.has(invocation.words)
        ? invocationFindings(invocation, { ...base, readsCopiedSlot: copiedSlots(read) })
        : otherWordFindings(invocation, flags, locate),
    ]),
  );
  const script = {
    invocations,
    ...callerReading(read),
    locate,
    graph: context.sourced?.callerGraph,
    findings: guardedGroupFindings(invocations, own, locate),
  };
  return [...linkedFindings(script, generatorRunWith(variables)), ...appended];
}

/**
 * The findings of the commands of a script and of their callers, with each generator command
 * and its callers decided as one group (caller-groups.ts).
 */
function linkedFindings(
  script: CallerScript & { readonly findings: ReadonlyMap<Invocation, readonly Finding[]> },
  runOf: (invocation: Invocation) => GeneratorRun | undefined,
): Finding[] {
  const { invocations, findings: own } = script;
  const callers = callerFindings(script, runOf);
  const decided = callerGroupFindings(
    [...callers.keys()].map((invocation) => {
      const program = runOf(invocation)?.program ?? 0;
      const outcome = callers.get(invocation);
      return {
        invocation,
        own: own.get(invocation) ?? [],
        callers: outcome?.findings ?? [],
        refusal: outcome?.refusal,
        program,
        at: script.locate(invocation.words[program]?.start ?? 0),
      };
    }),
  );
  const ownOf = (invocation: Invocation) =>
    decided.get(invocation)?.own ?? own.get(invocation) ?? [];
  return [
    ...[...decided.values()].flatMap((member) => member.callers),
    ...invocations.flatMap(ownOf),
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
