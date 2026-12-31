import {
  type Finding,
  type Locate,
  type ProgramPlace,
  programArgumentFindings,
} from "../argument-findings.js";
import type { ManualStep } from "../migration-findings.js";
import { type OpenReason, unseenValueOf } from "../open-reasons.js";
import { MIGRATED_GENERATOR_COMMAND } from "../package-names.js";
import { RENAME_PROOF, type RenameProof } from "../rename-proof.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { writtenSpanOf } from "../word-places.js";
import { argvReading, type OpenWord } from "./argv-roles.js";
import { newGeneratorSteps } from "./new-generator-steps.js";
import type { RenameRefusal } from "./rename-refusals.js";
import { spelledFlags } from "./spelled-flags.js";
import {
  isWholeExpansion,
  type KnowledgeSources,
  knownWord,
  type WordKnowledge,
} from "./word-knowledge.js";

/**
 * The one place that renames a command (ADR-048, "Fail closed"): the policy's decision to rename
 * the program word becomes a `command-renamed` change only with a RenameProof, which this module
 * alone builds. The proof says the argv rule (argv-roles.ts) gave every word after the program a
 * role and every old flag there has its edit. A refusal keeps the whole invocation, name and
 * flags, with one step at the name that names the refusing word, so neither generator ever gets
 * the other's flags (the renames of one invocation are atomic).
 */

/** Whether the Source writes the text of a span of a read text as it is, in one piece. */
export type IsWrittenAsIs = (span: Span) => boolean;

/** Every span of a script file is the file's own text. */
export const WRITTEN_AS_IS: IsWrittenAsIs = () => true;

/** What the argv of a command is read with: places, variables, and the Source's pieces. */
export interface ArgvContext extends KnowledgeSources {
  readonly locate: Locate;
  readonly isWrittenAsIs: IsWrittenAsIs;
}

/** A command to rename, or not: its program word, the decided rename span, and its argv. */
export interface RenameInput {
  readonly program: ShellWord;
  /** Where the policy renames the program word; none where the program is a variable's. */
  readonly rename: Span | undefined;
  /** The findings of the program word other than its rename (a hole's step). */
  readonly others: readonly Finding[];
  readonly argv: readonly ShellWord[];
  readonly place: ProgramPlace;
}

/** The step of a word whose known values spell old flags, which they keep. */
function spelledStep(knowledge: WordKnowledge, flags: readonly string[], locate: Locate) {
  const { word } = knowledge;
  const manualStep: ManualStep = {
    kind: "flags-in-variable",
    location: locate(word.start),
    variable: word.raw,
    flags,
  };
  const wordSpan = writtenSpanOf(word);
  return { offset: word.start, manualStep, wordSpan, blockerSpan: wordSpan };
}

/**
 * Whether the readers of arguments read the old flags of a word: a variable as a whole with one
 * value (argument-findings.ts); not the values of a choice (`$(if $(X),-it,)`), nor a value
 * glued to other text (`$(F)t`), which only the automata of glued flags read.
 */
function isReadAsArgument(knowledge: WordKnowledge, context: ArgvContext): boolean {
  const reference = context.variables.referenceAt(knowledge.word);
  const isOneValue = reference !== undefined && reference.alternatives === undefined;
  return isOneValue && isWholeExpansion(knowledge);
}

/**
 * The findings of the words whose old flags the readers of arguments do not read: the flags
 * their known pieces spell (glued values, each value of a choice, a matrix value), a step each;
 * a brace list of unknown words refuses as open.
 */
function spelledFindings(words: readonly WordKnowledge[], context: ArgvContext): Finding[] {
  return words.flatMap((knowledge): Finding[] => {
    if (isReadAsArgument(knowledge, context)) {
      return [];
    }
    const spelled = spelledFlags(knowledge, context.isBraceShell);
    const { word } = knowledge;
    if (spelled.isBraceOpen) {
      const blockerSpan = writtenSpanOf(word);
      return [
        {
          offset: word.start,
          blockerSpan,
          blockerValue: unseenValueOf("parameter"),
        },
      ];
    }
    return spelled.flags.length === 0
      ? []
      : [spelledStep(knowledge, spelled.flags, context.locate)];
  });
}

/**
 * The refusal of a finding of an argv: a flag quotes split, flags a variable holds, or a word
 * with no role, with the reason the argv rule gives it (`reasons`, by the word's start).
 */
function findingRefusal(
  finding: Finding,
  reasons: ReadonlyMap<number, OpenReason>,
): RenameRefusal[] {
  const { manualStep, blockerSpan: span } = finding;
  if (span === undefined) {
    return [];
  }
  if (manualStep?.kind === "split-flag") {
    return [{ kind: "split-flag", flag: manualStep.flag, span } as const];
  }
  if (manualStep?.kind === "flags-in-variable") {
    return [{ kind: "flags-in-variable", flags: manualStep.flags, span } as const];
  }
  const reason = reasons.get(span.start);
  return [
    {
      kind: "free-word",
      span,
      ...(reason === undefined ? {} : { reason }),
    } as const,
  ];
}

/** What the argv of a command gives: its findings, refusals, and the open words it accepts. */
interface ReadArgv {
  readonly findings: readonly Finding[];
  readonly refusals: readonly RenameRefusal[];
  /** The refusing word that the step of a kept name names. */
  readonly blocker: Finding | undefined;
  readonly openSpec: Span | undefined;
  readonly openValues: readonly Span[];
}

/**
 * The refusing word that a step names. Of the open words it is the first that may be any number
 * of words: in `gen "$SPEC" "${FLAGS[@]}"` the spec alone would refuse nothing. A word whose old
 * flags are known is named where it comes first.
 */
function namedBlocker(findings: readonly Finding[], refused: readonly OpenWord[]) {
  const first = findings.find(({ blockerSpan }) => blockerSpan !== undefined);
  if (first === undefined || !isOnlyRefusal(first)) {
    return first;
  }
  const many = refused.find(({ isAnyNumber }) => isAnyNumber);
  const isMany = (one: Finding) =>
    isOnlyRefusal(one) && one.blockerSpan?.start === many?.span.start;
  return findings.find(isMany) ?? first;
}

/** The findings and refusals of the words after a program. */
function readArgv(input: Pick<RenameInput, "argv" | "place">, context: ArgvContext): ReadArgv {
  const { argv, place } = input;
  const { locate, variables } = context;
  const words = argv.map((word) => knownWord(word, context));
  const reading = argvReading(words);
  const refused = reading.refused.map(
    ({ span, reason }): Finding => ({
      offset: span.start,
      blockerSpan: span,
      blockerValue: unseenValueOf(reason),
    }),
  );
  const own = programArgumentFindings(argv, place, locate, variables);
  const findings = [...own, ...spelledFindings(words, context), ...refused].sort(
    (one, other) => one.offset - other.offset,
  );
  const reasons = new Map(reading.refused.map(({ span, reason }) => [span.start, reason]));
  const refusals: RenameRefusal[] = findings.flatMap((finding) => findingRefusal(finding, reasons));
  return {
    findings,
    refusals,
    blocker: namedBlocker(findings, reading.refused),
    openSpec: reading.openSpec,
    openValues: reading.openValues,
  };
}

/** The old flags that renames of flags change, or that refusing steps keep. */
export const oldFlags = (findings: readonly Finding[]): string[] =>
  findings.flatMap(({ change, manualStep }) => {
    if (change?.kind === "flag-renamed") {
      return [change.from];
    }
    if (manualStep?.kind === "split-flag") {
      return [manualStep.flag];
    }
    return manualStep?.kind === "flags-in-variable" ? manualStep.flags : [];
  });

/** Whether a finding renames a flag or refuses: what a kept name keeps too. */
const isFlagFinding = (finding: Finding): boolean =>
  finding.change?.kind === "flag-renamed" || finding.blockerSpan !== undefined;

/** Whether a finding only refuses: a word with no role, with no step of its own. */
export const isOnlyRefusal = ({ blockerSpan, manualStep, change }: Finding): boolean =>
  blockerSpan !== undefined && manualStep === undefined && change === undefined;

/** Where a kept name is, and the finding that refused its rename, if the name is written. */
interface KeptName {
  readonly rename: Span;
  readonly location: string;
  readonly blocker: Finding | undefined;
}

/**
 * The one step of a kept invocation, at its name, with the kept flags and the word that refused
 * it: step-words.ts names both as the Source writes them.
 */
function keptNameStep(input: RenameInput, at: KeptName, argv: ReadArgv): Finding {
  const { rename, location, blocker } = at;
  const kept = [...new Set(oldFlags(argv.findings))];
  const manualStep: ManualStep = {
    kind: "old-name-in-command",
    location,
    word: "",
    ...(kept.length === 0 ? {} : { keptFlags: kept }),
    ...(blocker === undefined ? {} : { blockedBy: "" }),
    ...(blocker?.blockerValue === undefined ? {} : { blockerValue: blocker.blockerValue }),
  };
  const blockerSpan = blocker?.blockerSpan;
  return {
    offset: input.program.start,
    manualStep,
    wordSpan: { start: rename.start, end: rename.end },
    ...(blockerSpan === undefined ? {} : { blockerSpan }),
  };
}

/** What the words after a kept program need where the program is changed by hand. */
export interface KeptRun {
  /** The old flags among them, which the step of the program names with it. */
  readonly flags: readonly string[];
  /** The steps of the other words: a flag's odd spelling, an option or a schema too many. */
  readonly findings: readonly Finding[];
}

/**
 * The words after a program that the tool keeps for a reason of its own (a pinned version, a
 * path of the old package): they are read as those of a run it renames, so the steps name all
 * that must change with the program.
 */
export function keptRun(
  input: Omit<RenameInput, "rename" | "others">,
  context: ArgvContext,
): KeptRun {
  const { findings } = readArgv(input, context);
  return {
    flags: [...new Set(oldFlags(findings))],
    findings: [
      ...findings.filter((finding) => !isFlagFinding(finding)),
      ...newGeneratorSteps(input.argv, context),
    ],
  };
}

/** The rename of a command, with its proof: only here (above). */
function provenRename(input: RenameInput, rename: Span, argv: ReadArgv, locate: Locate): Finding {
  const flagEdits = argv.findings.flatMap(({ edit, change }) =>
    edit !== undefined && change?.kind === "flag-renamed"
      ? [{ start: edit.start, end: edit.end }]
      : [],
  );
  const fields = {
    flagEdits,
    openSpec: argv.openSpec,
    openValues: argv.openValues,
  };
  // The one cast to the proof's brand, which has no value: this function is where the proof
  // holds (ADR-048); test/no-proof-casts.test.ts allows it here alone.
  const proof = fields as unknown as RenameProof;
  const offset = input.program.start;
  const change = {
    kind: "command-renamed",
    location: locate(offset),
    [RENAME_PROOF]: proof,
  } as const;
  return {
    offset,
    edit: { ...rename, text: MIGRATED_GENERATOR_COMMAND },
    change,
  };
}

/**
 * The findings of a command whose program the policy renames or whose variable may run the
 * generator, and of its argv, atomic (above). With no rename at the word (the program is a
 * variable's), the refusing words stay as findings, so the readers of held values keep the
 * variable's rename (held-program-blocks.ts). A run of the generator, by its name or by a
 * variable that holds nothing else, gets a step at each word of its argv that the new generator
 * ignores or stops at, renamed or kept.
 */
export function provenFindings(input: RenameInput, context: ArgvContext): Finding[] {
  const { rename, argv, place } = input;
  const found = decidedFindings(input, context);
  return rename === undefined && place.use?.program !== "generator"
    ? found
    : [...found, ...newGeneratorSteps(argv, context)];
}

/** The findings of a command and of its argv, atomic (above). */
function decidedFindings(input: RenameInput, context: ArgvContext): Finding[] {
  const argv = readArgv(input, context);
  const { rename, others } = input;
  if (rename === undefined) {
    return [...others, ...argv.findings];
  }
  const isNameWritten = context.isWrittenAsIs(rename);
  if (isNameWritten && argv.refusals.length === 0) {
    const renamed = provenRename(input, rename, argv, context.locate);
    return [...others, renamed, ...argv.findings.filter((finding) => !isOnlyRefusal(finding))];
  }
  const location = context.locate(input.program.start);
  const kept = {
    rename,
    location,
    blocker: isNameWritten ? argv.blocker : undefined,
  };
  const step = keptNameStep(input, kept, argv);
  return [...others, step, ...argv.findings.filter((finding) => !isFlagFinding(finding))];
}
