import type { OpenEdge } from "../closed-set.js";
import { type ManagerInvocation, readManagerInvocation } from "../manager-invocations.js";
import type { ScriptCallSite } from "../package-script-sites.js";
import { APPENDED_PROBE, lastTakesAppended } from "../project-commands.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { builtinReplacements } from "../shell-policy/builtin-replacements.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import { ownParsedCommands } from "../shell-policy/parsed-commands.js";
import { isShadowed } from "../shell-policy/script-call-findings.js";
import { APPENDED_WORDS } from "./appended-calls.js";
import type { ArgPiece } from "./caller-slots.js";
import { mayBeginFlag } from "./flag-places.js";
import type { GraphCall } from "./graph-calls.js";
import { manifestBody, scriptTextPath } from "./shell-bodies.js";
import { ShellCalls } from "./shell-calls.js";

/**
 * The manifest front-end of the call graph (docs/architecture/migrate-call-graph.md, "Stage 2 as
 * designed"): a package.json script is a body whose text the shell front-end reads, and a
 * package manager that runs it appends the words of the call to its text, so they reach its
 * last command. Each manager passes the words after the script's name by its own rule for `--`:
 * npm drops the first and reads an option anywhere before it; pnpm passes it on (pnpm 7.0.0);
 * yarn and bun document no rule, so it may give no word at all.
 */

/** A script of a manifest: its text and the line of the manifest it is written on. */
export interface ManifestScript {
  readonly manifest: string;
  readonly name: string;
  readonly text: string;
  readonly line: number;
}

const END_OF_OPTIONS = "--";
const NPM = "npm";
const PNPM = "pnpm";
const OPEN_WORDS: OpenEdge = "open-words";
const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
const KEY_SEPARATOR = "\u0000";
/** The text of a word before the first part the shell expands or a runner fills. */
const LITERAL_START_RE = /^[^$`{]*/;

/** A piece that may give no field, as a manager may read it as its own or drop it. */
const unproven = (piece: ArgPiece): ArgPiece => ({ ...piece, isOneField: false });

/**
 * The pieces a manager passes, read at the indexes of its passed words (above). npm may read an
 * expansion before its `--` as its own option; yarn and bun may drop the first `--`.
 */
function runnerRule(call: ManagerInvocation, values: readonly string[], pieces: ArgPiece[]) {
  const end = values.indexOf(END_OF_OPTIONS, call.programAt + 1);
  return pieces.map((piece, offset) => {
    const at = call.passedAt[offset] ?? 0;
    if (call.manager === NPM) {
      const mayBeOption = piece.kind === "forward" || expandsWord(piece.value);
      return mayBeOption && (end === -1 || at < end) ? unproven(piece) : piece;
    }
    const isEnd = call.manager !== PNPM && at === end;
    return isEnd ? unproven(piece) : piece;
  });
}

/** Whether a manager call passes on a word appended after its own words. */
function passesAppended(values: readonly string[]): boolean {
  const probed = readManagerInvocation([...values, APPENDED_PROBE]);
  return probed?.passedAt.includes(values.length) === true;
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
    const values = invocation.words.map(({ value }) => value);
    const isLast = invocation.words[0]?.start === appendedAt;
    const isManager = readManagerInvocation(values) !== undefined;
    return isLast && (!isManager || passesAppended(values)) ? [...own, APPENDED_WORDS] : own;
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

/** What the calls of a script are read with. */
export interface ScriptRunReading {
  /** The shell calls of a file, or of a script's text for a command of a manifest script. */
  readonly shellOf: (path: string, script: string | undefined) => ShellCalls | undefined;
}

/** The key of a command: its place, which is one for a whole script's text, and its words. */
const keyOf = (location: string, values: readonly string[]): string =>
  [location, ...values].join(KEY_SEPARATOR);

/** The manager calls of a shell text by place and words, in the order of the text. */
function managerCalls(shell: ShellCalls): Map<string, GraphCall[]> {
  const found = new Map<string, GraphCall[]>();
  const replacements = builtinReplacements(shell.commands);
  for (const invocation of shell.commands) {
    const values = invocation.words.map(({ value }) => value);
    const read = readManagerInvocation(values);
    if (read !== undefined) {
      const rule = (pieces: ArgPiece[]) => runnerRule(read, values, pieces);
      const at = read.programAt;
      const call = shell.callOfWords({ invocation, at, indexes: read.passedAt, rule });
      const isFed = read.passedAt.some((at) => at >= values.length);
      const isSure = call.isSure && !isShadowed(replacements, invocation);
      const ruled = { ...call, isSure, edge: isFed ? OPEN_WORDS : call.edge };
      const key = keyOf(call.location, values);
      found.set(key, [...(found.get(key) ?? []), ruled]);
    }
  }
  return found;
}

/** Whether a word that expands may be an old flag, by its literal start (flag-places.ts). */
const mayGive = (value: string): boolean => mayBeginFlag(LITERAL_START_RE.exec(value)?.[0] ?? "");

/** The call of a site that no shell text gives: its passed words as written pieces. */
function writtenCall(site: ScriptCallSite): GraphCall {
  const { command, passed, passesOn } = site;
  const location = `${command.path}:${command.line}`;
  const written = passed.map((value): ArgPiece => {
    const isOneField = !expandsWord(value);
    return { kind: "written", value, isOneField, isFlagRuledOut: !isOneField && !mayGive(value) };
  });
  const { script } = command;
  return {
    ...{ from: script === undefined ? undefined : manifestBody(command.path, script) },
    ...{ path: command.path, at: 0, location },
    pieces: passesOn ? [...written, APPENDED_WORDS] : written,
    isSure: false,
    isEditable: false,
  };
}

/** The calls that run a script: each site, read from its shell text where it has one. */
export function scriptRuns(sites: readonly ScriptCallSite[], reading: ScriptRunReading) {
  const known = new Map<ShellCalls, Map<string, GraphCall[]>>();
  const used = new Map<string, number>();
  return sites.map((site): GraphCall => {
    const { command } = site;
    const shell = reading.shellOf(command.path, command.script);
    const calls = shell === undefined ? undefined : (known.get(shell) ?? managerCalls(shell));
    if (shell !== undefined && calls !== undefined) {
      known.set(shell, calls);
    }
    const isScript = command.script !== undefined && shell !== undefined;
    const location = isScript ? shell.locate(0) : `${command.path}:${command.line}`;
    const key = keyOf(location, command.values);
    const index = used.get(key) ?? 0;
    used.set(key, index + 1);
    const call = calls?.get(key)?.[index];
    return call === undefined ? writtenCall(site) : { ...call, isSure: call.isSure && site.isSure };
  });
}
