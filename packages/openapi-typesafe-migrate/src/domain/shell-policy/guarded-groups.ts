import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import { WRITERS } from "../shell-invocations/producer-texts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { lastAtMost } from "../source/span-cover.js";
import { writtenSpanOf } from "../word-places.js";
import { decide } from "./decide.js";
import { fileTestOperands } from "./file-tests.js";
import { policyWord } from "./program-decisions.js";
import { oldFlags } from "./proven-rename.js";

/**
 * The coarse group of a test (ADR-048, round 29). A command whose status decides what runs
 * (before `&&` or `||`, in an `if`, `while` or `until` condition) and that names the generator
 * in a way the tool does not rename (`grep -q openapi-typescript`, `has openapi-typescript`, a
 * kept path) may pick the old generator. Every run and install of the generator in the same
 * body is then kept, with a step that names the test and the runs: the body is the unit, so the
 * tool never has to tell which command decides which. Printed text is no test.
 */

/** A character that may stand in a package name, so the name next to it is another word. */
const NAME_CHARACTER_RE = /[\w.-]/;

/** How many times a word names the generator as a whole word. */
export function mentionCount(value: string): number {
  let count = 0;
  for (let at = value.indexOf(GENERATOR_COMMAND); at !== -1; ) {
    const end = at + GENERATOR_COMMAND.length;
    const isWhole =
      !NAME_CHARACTER_RE.test(value[at - 1] ?? "") && !NAME_CHARACTER_RE.test(value[end] ?? "");
    count += isWhole ? 1 : 0;
    at = value.indexOf(GENERATOR_COMMAND, end);
  }
  return count;
}

/** Whether a finding renames the generator's name: its command, or a package or path word. */
const isGeneratorRename = ({ edit, change }: Finding): boolean =>
  edit !== undefined &&
  (change?.kind === "command-renamed" ||
    (change?.kind === "package-name-renamed" && change.from === GENERATOR_COMMAND));

/** The scope that a command's body is: its function's, its shell's, or the script's own. */
function bodyOf(scope: CommandScope): CommandScope {
  let current = scope;
  while (current.kind !== "function" && current.kind !== "shell" && current.kind !== "script") {
    current = current.parent;
  }
  return current;
}

/** How many of the sorted offsets are below a bound, by binary search (`lastAtMost`). */
function countBelow(sorted: readonly number[], bound: number): number {
  const last = lastAtMost(sorted, bound - 1);
  return (sorted[last] ?? bound) < bound ? last + 1 : 0;
}

/**
 * A word of a test that names the generator more often than renames reach it; the renames are
 * sorted, so a word counts its own in log time.
 */
function keptMention(words: readonly ShellWord[], renamed: readonly number[]) {
  return words.find((word) => {
    const renames = countBelow(renamed, word.end) - countBelow(renamed, word.start);
    return mentionCount(word.value) > renames;
  });
}

/** The tests of a text that keep an old name, each with the word that names it. */
function keptTests(invocations: readonly Invocation[], renamed: readonly number[]) {
  return invocations.flatMap((invocation) => {
    const program = invocation.words[commandRoles(invocation.words).program ?? -1];
    if (invocation.isTest !== true || WRITERS.has(program?.value ?? "")) {
      return [];
    }
    const word = keptMention(invocation.words, renamed);
    return word === undefined ? [] : [{ invocation, word }];
  });
}

/** The findings of one run kept with the test: its renames go, one step stands at its name. */
function keptRunFindings(own: readonly Finding[], step: (offset: number) => Finding): Finding[] {
  const first = own.find(isGeneratorRename);
  const others = own.filter((finding) => finding.edit === undefined);
  return first === undefined ? [...own] : [step(first.offset), ...others];
}

/** The commands of each body of a text, so that a group reads only its own body. */
function bodiesOf(invocations: readonly Invocation[]): Map<CommandScope, Invocation[]> {
  const bodies = new Map<CommandScope, Invocation[]>();
  for (const invocation of invocations) {
    const body = bodyOf(invocation.scope);
    const members = bodies.get(body) ?? [];
    members.push(invocation);
    bodies.set(body, members);
  }
  return bodies;
}

/**
 * The findings of the commands of a text, which a group changes in place, with the commands of
 * each body and the bodies already grouped each way: a body is grouped once in each direction,
 * by its first keeper, so a body of many tests stays linear.
 */
type TextFindings = Map<Invocation, readonly Finding[]> & {
  readonly locate: Locate;
  readonly bodies: ReadonlyMap<CommandScope, readonly Invocation[]>;
  readonly grouped: Readonly<Record<KeptWith["keptBy"], Set<CommandScope>>>;
};

/** Whether a body is still to be grouped in a direction; from now on it counts as grouped. */
function isFirstOfBody(found: TextFindings, invocation: Invocation, keptBy: KeptWith["keptBy"]) {
  const body = bodyOf(invocation.scope);
  const grouped = found.grouped[keptBy];
  const isFirst = !grouped.has(body);
  grouped.add(body);
  return isFirst;
}

/** A command that keeps the generator's name, by its word, and the commands kept with it. */
interface Keeper {
  readonly invocation: Invocation;
  readonly word: ShellWord;
  readonly keptBy: KeptWith["keptBy"];
  readonly joins: (invocation: Invocation, findings: readonly Finding[]) => boolean;
}

/** Keeps each command of the keeper's body that it joins, with a step that names the keeper. */
function keepGroup(keeper: Keeper, found: TextFindings) {
  const { invocation, word, keptBy, joins } = keeper;
  const { locate } = found;
  const members = (found.bodies.get(bodyOf(invocation.scope)) ?? []).filter(
    (other) =>
      joins(other, found.get(other) ?? []) && (found.get(other) ?? []).some(isGeneratorRename),
  );
  const places = members.map((member) =>
    locate(found.get(member)?.find(isGeneratorRename)?.offset ?? 0),
  );
  const kept: KeptWith = { keptBy, test: locate(word.start), testWord: word.raw, runs: places };
  for (const member of members) {
    const own = found.get(member) ?? [];
    const flags = [...new Set(oldFlags(own.filter(({ edit }) => edit !== undefined)))];
    const step = (offset: number): Finding => ({
      ...keptStep(offset, flags.length === 0 ? kept : { ...kept, flags }, locate),
      wordSpan: writtenSpanOf(word),
    });
    found.set(member, keptRunFindings(own, step));
  }
}

/**
 * The program word of a run of the generator whose name is kept: the policy would rename it as
 * the generator, but a step, no rename, stands at it (a refused argv, a test of its body).
 */
function keptRunWord(invocation: Invocation, findings: readonly Finding[]): ShellWord | undefined {
  const index = commandRoles(invocation.words).program;
  const program = index === undefined ? undefined : invocation.words[index];
  if (index === undefined || program === undefined) {
    return undefined;
  }
  if (decide(policyWord(invocation, index), "program").kind !== "rename") {
    return undefined;
  }
  const isKept =
    !findings.some(isGeneratorRename) &&
    findings.some(
      (finding) => finding.manualStep !== undefined && finding.offset === program.start,
    );
  return isKept ? program : undefined;
}

/** Whether a command is a file test (`test`, `[`, `[[` with a file operator). */
function isFileTest({ words }: Invocation): boolean {
  const program = commandRoles(words).program;
  return program !== undefined && fileTestOperands(words, program).size > 0;
}

/**
 * The findings of each command of a text with the coarse groups of its body applied, both ways:
 * a test that keeps an old name keeps each command that renames the generator, and a run whose
 * name is kept keeps each file test of the generator, so a test and its run always agree.
 */
export function guardedGroupFindings(
  invocations: readonly Invocation[],
  own: ReadonlyMap<Invocation, readonly Finding[]>,
  locate: Locate,
): ReadonlyMap<Invocation, readonly Finding[]> {
  const grouped = { test: new Set<CommandScope>(), run: new Set<CommandScope>() };
  const found = Object.assign(new Map(own), { locate, bodies: bodiesOf(invocations), grouped });
  const renames = invocations.flatMap((invocation) =>
    (own.get(invocation) ?? []).filter(isGeneratorRename),
  );
  const offsets = renames.map((finding) => finding.edit?.start ?? finding.offset);
  offsets.sort((left, right) => left - right);
  for (const { invocation, word } of keptTests(invocations, offsets)) {
    if (isFirstOfBody(found, invocation, "test")) {
      keepGroup({ invocation, word, keptBy: "test", joins: () => true }, found);
    }
  }
  for (const invocation of invocations) {
    const word = keptRunWord(invocation, found.get(invocation) ?? []);
    if (word !== undefined && isFirstOfBody(found, invocation, "run")) {
      keepGroup({ invocation, word, keptBy: "run", joins: isFileTest }, found);
    }
  }
  return found;
}

/** Why a command was kept, where its keeper is, and the places of every command kept with it. */
interface KeptWith {
  readonly keptBy: "test" | "run";
  readonly test: string;
  readonly testWord: string;
  readonly runs: readonly string[];
  readonly flags?: readonly string[];
}

/** The step of a run kept with its test, at the run's name. */
const keptStep = (offset: number, kept: KeptWith, locate: Locate): Finding => ({
  offset,
  manualStep: { kind: "guarded-run-kept", location: locate(offset), ...kept },
});
