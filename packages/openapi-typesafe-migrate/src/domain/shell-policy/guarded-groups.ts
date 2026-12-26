import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import { WRITERS } from "../shell-invocations/producer-texts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { decide } from "./decide.js";
import { fileTestOperands } from "./file-tests.js";
import { policyWord } from "./program-decisions.js";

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
function mentionCount(value: string): number {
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

/** A word of a test that names the generator more often than renames reach it. */
function keptMention(words: readonly ShellWord[], renamed: readonly number[]) {
  return words.find((word) => {
    const renames = renamed.filter((offset) => word.start <= offset && offset < word.end);
    return mentionCount(word.value) > renames.length;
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

/** The findings of the commands of a text, which a group changes in place. */
type TextFindings = Map<Invocation, readonly Finding[]> & { readonly locate: Locate };

/** A command that keeps the generator's name, by its word, and the commands kept with it. */
interface Keeper {
  readonly invocation: Invocation;
  readonly word: ShellWord;
  readonly keptBy: KeptWith["keptBy"];
  readonly joins: (invocation: Invocation, findings: readonly Finding[]) => boolean;
}

/** Keeps each command of the keeper's body that it joins, with a step that names the keeper. */
function keepGroup(keeper: Keeper, invocations: readonly Invocation[], found: TextFindings) {
  const { invocation, word, keptBy, joins } = keeper;
  const { locate } = found;
  const body = bodyOf(invocation.scope);
  const members = invocations.filter(
    (other) =>
      bodyOf(other.scope) === body &&
      joins(other, found.get(other) ?? []) &&
      (found.get(other) ?? []).some(isGeneratorRename),
  );
  const places = members.map((member) =>
    locate(found.get(member)?.find(isGeneratorRename)?.offset ?? 0),
  );
  const kept: KeptWith = { keptBy, test: locate(word.start), testWord: word.raw, runs: places };
  for (const member of members) {
    const step = (offset: number) => keptStep(offset, kept, locate);
    found.set(member, keptRunFindings(found.get(member) ?? [], step));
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
  const found = Object.assign(new Map(own), { locate });
  const renames = invocations.flatMap((invocation) =>
    (own.get(invocation) ?? []).filter(isGeneratorRename),
  );
  const offsets = renames.map((finding) => finding.edit?.start ?? finding.offset);
  for (const { invocation, word } of keptTests(invocations, offsets)) {
    keepGroup({ invocation, word, keptBy: "test", joins: () => true }, invocations, found);
  }
  for (const invocation of invocations) {
    const word = keptRunWord(invocation, found.get(invocation) ?? []);
    if (word !== undefined) {
      const joins = isFileTest;
      keepGroup({ invocation, word, keptBy: "run", joins }, invocations, found);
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
}

/** The step of a run kept with its test, at the run's name. */
const keptStep = (offset: number, kept: KeptWith, locate: Locate): Finding => ({
  offset,
  manualStep: { kind: "guarded-run-kept", location: locate(offset), ...kept },
});
