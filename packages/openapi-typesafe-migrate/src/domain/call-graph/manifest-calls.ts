import type { OpenEdge } from "../closed-set.js";
import {
  type ManagerInvocation,
  passingRules,
  readManagerInvocation,
} from "../manager-invocations.js";
import type { ScriptCallSite } from "../package-script-sites.js";
import { lastTakesAppended } from "../project-commands.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { builtinReplacements } from "../shell-policy/builtin-replacements.js";
import { ownParsedCommands } from "../shell-policy/parsed-commands.js";
import { isShadowed } from "../shell-policy/script-call-findings.js";
import { APPENDED_WORDS } from "./appended-calls.js";
import type { ArgPiece } from "./caller-slots.js";
import type { GraphCall } from "./graph-calls.js";
import { throughRunners } from "./runner-pieces.js";
import { manifestBody, scriptTextPath } from "./shell-bodies.js";
import { ShellCalls } from "./shell-calls.js";
import {
  commandCall,
  type ShellSite,
  type ShellsOf,
  SiteCalls,
  writtenPieces,
} from "./site-calls.js";

/**
 * The manifest front-end of the call graph (docs/architecture/migrate-call-graph.md, "Stage 2 as
 * designed"): a package.json script is a body whose text the shell front-end reads, and a
 * package manager that runs it appends the words of the call to its text, so they reach its
 * last command. Each manager passes the words after the script's name by its own rule for `--`
 * (runner-rules.ts), the written words and the appended ones alike.
 */

/** A script of a manifest: its text and the line of the manifest it is written on. */
export interface ManifestScript {
  readonly manifest: string;
  readonly name: string;
  readonly text: string;
  readonly line: number;
  readonly offsetOf?: ((index: number) => number) | undefined;
}

const END_OF_OPTIONS = "--";
const OPEN_WORDS: OpenEdge = "open-words";
const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";

/**
 * The pieces a manager passes, read at the indexes of its passed words (above): those up to its
 * `--` by the manager's rule, which the reader of its literal words has dropped already where it
 * is npm's.
 */
function runnerRule(call: ManagerInvocation, values: readonly string[], pieces: ArgPiece[]) {
  const isRuled = (_: ArgPiece, offset: number) =>
    (passingRules(call, values, call.passedAt[offset]) ?? []).length > 0;
  const ruled = pieces.filter(isRuled);
  return [
    ...throughRunners(ruled, passingRules(call, values, call.programAt + 1) ?? []),
    ...pieces.slice(ruled.length),
  ];
}

/** The words appended to a script's last command, as a call it makes there passes them on. */
function appendedPieces(values: readonly string[]): readonly ArgPiece[] {
  const manager = readManagerInvocation(values);
  const rules = manager === undefined ? [] : passingRules(manager, values);
  return rules === undefined ? [] : throughRunners([APPENDED_WORDS], rules);
}

/**
 * The pieces of a call in a script's text: its own frame has no parameters (the manager runs
 * the text with none), so a forward of them gives no word, or one empty word where it is one
 * field; the last command gets the appended words.
 */
function scriptPieces(shell: () => ShellCalls, script: ManifestScript, appendedAt: number) {
  const body = manifestBody(script.manifest, script.name);
  return (invocation: Invocation, pieces: ArgPiece[]): ArgPiece[] => {
    const isOwnFrame = shell().bodyOf(invocation) === body;
    const own = isOwnFrame ? pieces.flatMap(emptyFrame) : pieces;
    if (invocation.words[0]?.start !== appendedAt) {
      return own;
    }
    const values = invocation.words.map(({ value }) => value);
    const inner = shell().innerCommandAt(invocation, values) ?? 0;
    return [...own, ...appendedPieces(values.slice(inner))];
  };
}

/** A piece of a frame with no parameters (above). */
const emptyFrame = (piece: ArgPiece): ArgPiece[] =>
  piece.kind === "written"
    ? [piece]
    : piece.isOneField
      ? [{ kind: "written", value: "", isOneField: true }]
      : [];

/** The calls of a script's text, read once by the shell front-end (above). */
export function scriptTextCalls(script: ManifestScript): ShellCalls {
  const path = scriptTextPath(script.manifest, script.name);
  const last = ownParsedCommands(script.text).at(-1)?.[0]?.start;
  const appendedAt = last !== undefined && lastTakesAppended(script.text, last) ? last : -1;
  let calls: ShellCalls | undefined;
  const runnerPieces = scriptPieces(() => calls as ShellCalls, script, appendedAt);
  calls = new ShellCalls(findInvocations(script.text), {
    path,
    locate: () => `${script.manifest}:${script.line}`,
    offsetOf: script.offsetOf,
    isEditable: true,
    isWholeFile: true,
    body: manifestBody(script.manifest, script.name),
    runnerPieces,
    takesRunnerWords: (invocation) => invocation.words[0]?.start === appendedAt,
  });
  return calls;
}

/**
 * Who else may run a script: anyone, with any words, where its last command ends its options
 * (`"gen": "openapi-typescript a.yaml --"`), which an author writes only for appended words.
 */
export function scriptEntry(text: string): OpenEdge | undefined {
  const last = ownParsedCommands(text).at(-1);
  const isEnd = last?.at(-1)?.value === END_OF_OPTIONS && lastTakesAppended(text);
  return isEnd ? NO_VISIBLE_CALLER : undefined;
}

/** The manager calls of a shell text, each with its command (site-calls.ts). */
function managerCalls(shell: ShellCalls): ShellSite<GraphCall>[] {
  const replacements = builtinReplacements(shell.commands);
  return shell.commands.flatMap((invocation) => {
    const values = shell.valuesOf(invocation);
    const inner = shell.innerCommandAt(invocation, values) ?? 0;
    const read = readManagerInvocation(values.slice(inner));
    if (read === undefined) {
      return [];
    }
    const rule = (pieces: ArgPiece[]) => runnerRule(read, values.slice(inner), pieces);
    const at = inner + read.programAt;
    const indexes = read.passedAt.map((index) => inner + index);
    const call = shell.callOfWords({ invocation, at, indexes, rule });
    const isFed = indexes.some((index) => index >= values.length);
    const isSure = inner === 0 && call.isSure && !isShadowed(replacements, invocation);
    return [{ invocation, call: { ...call, isSure, edge: isFed ? OPEN_WORDS : call.edge } }];
  });
}

/** The call of a site that no shell text gives: its passed words as written pieces. */
function writtenCall({ command, passed, appendedBy }: ScriptCallSite): GraphCall {
  const appended = appendedBy === undefined ? [] : throughRunners([APPENDED_WORDS], appendedBy);
  return { ...commandCall(command), pieces: [...writtenPieces(passed), ...appended] };
}

/** The calls that run a script: each site, read from its shell text where it has one. */
export class ScriptRuns {
  private readonly calls: SiteCalls<ScriptCallSite, GraphCall>;

  constructor(shellsOf: ShellsOf) {
    this.calls = new SiteCalls({ shellsOf, read: managerCalls, written: writtenCall });
  }

  /** The call of each site, in order. */
  callsOf(sites: readonly ScriptCallSite[]): GraphCall[] {
    return this.calls.callsOf(sites).map((call, index) => ({
      ...call,
      isSure: call.isSure && sites[index]?.isSure === true,
    }));
  }
}
