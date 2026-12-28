import type { StepFiles } from "./ci-step-files.js";
import { commandRoles } from "./command-roles.js";
import { runScripts } from "./github-env-scripts.js";
import { isAnyOutput, OUTPUT_FILE } from "./github-step-outputs.js";
import type { ShellText } from "./job-shells.js";
import { appendAll } from "./list-append.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";
import { type LeftName, PriorNames, type PriorShell } from "./shell-policy/prior-names.js";
import { type ProgramSite, pathValueChange } from "./shell-policy/search-path.js";

/**
 * What a GitHub step's text, and the project scripts it runs, write to `$GITHUB_ENV` and
 * `$GITHUB_PATH`, as ops that apply to what the files held before (github-step-shells.ts). Each
 * script text is read once (`EnvReads.ops`), whatever the number of steps or scripts that run
 * it, and ops are applied with a stack of their own, so a long chain of scripts that run each
 * other costs its length. A script that runs itself, directly or through others, may write any
 * name. A PATH write keeps one value of each kind a search for the generator reads
 * (search-path.ts: a wrapper, a folder the tool cannot read, none), which decides as all the
 * values would, so PATH holds at most three values however many steps add to it.
 */

const ENVIRONMENT_FILE = "GITHUB_ENV";
const PATH_FILE = "GITHUB_PATH";
const PATH_NAME = "PATH";
/** The PATH before the job's writes, as a value that adds to it writes it. */
const OLD_PATH = "$PATH";
const ECHO = "echo";
/** A step runs in the project's root. */
const ROOT_FOLDERS: readonly string[] = [""];
/** A `NAME=value` line, as `$GITHUB_ENV` reads it. */
const ENVIRONMENT_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
/** Characters of a written word whose value the shell computes. */
const EXPANDING = /[$`\\]/;

/** One thing a text does to the environment files, in order. */
export type EnvOp =
  | { readonly kind: "names"; readonly own: ReadonlyMap<string, LeftName> }
  | { readonly kind: "path"; readonly folder: string | undefined }
  | { readonly kind: "script"; readonly text: string; readonly folder: string }
  /** An official action, which writes the names a rule matches (github-official-actions.ts). */
  | { readonly kind: "rule"; readonly written: (name: string) => boolean }
  | { readonly kind: "open" };

const OPEN_OP: EnvOp = { kind: "open" };

/** The files steps run, and the ops of each script text read so far. */
export interface EnvReads {
  readonly files: StepFiles | undefined;
  readonly ops: Map<string, readonly EnvOp[]>;
}

/** The outputs of the step a text is: their names' prefix, undefined for a step with no `id`. */
export interface StepOutputs {
  readonly prefix: string | undefined;
}

/** A part of a text, from `from` up to `until`, and the outputs of its step (outputOps). */
interface TextPart {
  readonly from: number;
  readonly until: number;
  readonly outputs?: StepOutputs | undefined;
}

/** The offsets in `text` where it names `file`, in a part of it. */
function placesOf(text: string, file: string, { from, until }: TextPart): number[] {
  const places: number[] = [];
  for (let at = text.indexOf(file); at >= 0; at = text.indexOf(file, at + file.length)) {
    if (at >= from && at < until) {
      places.push(at);
    }
  }
  return places;
}

/**
 * The one word that an `echo` redirected to the file at `at` writes, and whether a hole of the
 * text is in it; undefined for any other write, which the tool cannot read.
 */
function echoedWord(text: ShellText, invocations: readonly Invocation[], at: number) {
  // A command that a variable holds runs only where it is evaluated: the line an `echo` writes
  // (`echo "C=npx …" >> "$GITHUB_ENV"`) holds one, read in place (env-file-writes.ts).
  const writer = invocations.findLast(
    (invocation) => invocation.heldBy === undefined && (invocation.words[0]?.start ?? at) <= at,
  );
  const words = writer?.words ?? [];
  const index = commandRoles(words).program ?? words.length;
  const [argument, ...rest] = words.slice(index + 1);
  const isRedirect = (words.at(-1)?.end ?? at) <= at;
  if (words[index]?.value !== ECHO || rest.length > 0 || !isRedirect || argument === undefined) {
    return undefined;
  }
  const isInHole = text.holes.some(
    (hole) => hole.start < argument.end && hole.end > argument.start,
  );
  return { word: argument, isInHole };
}

/** The name and value an `echo NAME=value` to `$GITHUB_ENV` sets; undefined for another write. */
function writtenName(text: ShellText, invocations: readonly Invocation[], at: number) {
  const echoed = echoedWord(text, invocations, at);
  const line = ENVIRONMENT_LINE.exec(echoed?.word.value ?? "");
  if (echoed === undefined || line === null) {
    return undefined;
  }
  const [, name = "", value = ""] = line;
  const isLiteral = !EXPANDING.test(echoed.word.raw) && !echoed.isInHole;
  return { name, values: isLiteral ? [value] : undefined, isWhole: true } satisfies LeftName;
}

/** The ops of the writes of a part of a text: the names it writes, then the PATH folders. */
function partOps(shell: ShellText, invocations: readonly Invocation[], part: TextPart): EnvOp[] {
  const own = new Map<string, LeftName>();
  for (const at of placesOf(shell.text, ENVIRONMENT_FILE, part)) {
    const written = writtenName(shell, invocations, at);
    if (written === undefined) {
      return [OPEN_OP];
    }
    own.set(written.name, written);
  }
  const paths = placesOf(shell.text, PATH_FILE, part).map((at): EnvOp => {
    const echoed = echoedWord(shell, invocations, at);
    const isRead = echoed !== undefined && !echoed.isInHole;
    return { kind: "path", folder: isRead ? echoed.word.value : undefined };
  });
  const outputs = outputOps(shell, invocations, part);
  return [...(own.size === 0 ? [] : [{ kind: "names", own } as const]), ...paths, ...outputs];
}

/**
 * The ops of the writes to `$GITHUB_OUTPUT` of a part of a text (round 23): in a step with an
 * `id`, each `echo name=value` sets that step's output; any other write may set any of them. A
 * script a step runs is read once for every step, so its writes may set any step's output; a
 * step without an `id` gives no output a later step can name.
 */
function outputOps(shell: ShellText, invocations: readonly Invocation[], part: TextPart) {
  const places = placesOf(shell.text, OUTPUT_FILE, part);
  if (places.length === 0 || part.outputs?.prefix === undefined) {
    return part.outputs === undefined && places.length > 0 ? [anyOutputOp(isAnyOutput)] : [];
  }
  const { prefix } = part.outputs;
  const own = new Map<string, LeftName>();
  for (const at of places) {
    const written = writtenName(shell, invocations, at);
    if (written === undefined) {
      return [anyOutputOp((name) => name.startsWith(prefix))];
    }
    own.set(`${prefix}${written.name}`, { ...written, name: `${prefix}${written.name}` });
  }
  return [{ kind: "names", own } as const];
}

const anyOutputOp = (written: (name: string) => boolean): EnvOp => ({ kind: "rule", written });

/**
 * The ops of a text that runs in `folder` (`""` for the project's root, undefined for one the
 * tool does not know): its own writes, and the scripts it runs where it runs them. `outputs`
 * names the step's outputs (outputOps); a script's text has none.
 */
export function textOps(
  shell: ShellText,
  reads: EnvReads,
  folder: string | undefined,
  outputs?: StepOutputs,
): EnvOp[] {
  const { text } = shell;
  const isWritten = [ENVIRONMENT_FILE, PATH_FILE, OUTPUT_FILE].some((file) => text.includes(file));
  if (!isWritten && reads.files === undefined) {
    return [];
  }
  const { invocations } = findInvocations(text);
  const scripts = reads.files === undefined ? [] : runScripts(invocations, reads.files, folder);
  const ops: EnvOp[] = [];
  let from = 0;
  for (const script of scripts) {
    appendAll(ops, partOps(shell, invocations, { from, until: script.at, outputs }));
    const { text: run, folder: runFolder = "" } = script;
    ops.push(run === undefined ? OPEN_OP : { kind: "script", text: run, folder: runFolder });
    from = script.at;
  }
  appendAll(ops, partOps(shell, invocations, { from, until: Number.POSITIVE_INFINITY, outputs }));
  return ops;
}

/** A script text and the folder it runs in, as one key. */
const scriptKey = ({ text, folder }: { text: string; folder: string }): string =>
  `${folder}\n${text}`;

/** The ops of a script text in a folder, read once. */
function scriptOps(script: { text: string; folder: string }, reads: EnvReads): readonly EnvOp[] {
  const key = scriptKey(script);
  const found =
    reads.ops.get(key) ?? textOps({ text: script.text, holes: [] }, reads, script.folder);
  reads.ops.set(key, found);
  return found;
}

/**
 * The PATH after a write that adds `folder` before it: one value of each kind the search for
 * the generator reads, the earlier one kept; open for a write the tool cannot read.
 */
function pathAfter(folder: string | undefined, before: LeftName | undefined, site: ProgramSite) {
  const earlier = before === undefined ? [] : before.values;
  if (folder === undefined || earlier === undefined) {
    return { name: PATH_NAME, values: undefined, isWhole: before?.isWhole === true };
  }
  const value = `${folder}:${OLD_PATH}`;
  const change = pathValueChange(value, site);
  const isKind = earlier.some((one) => pathValueChange(one, site) === change);
  // The runner's PATH stays after the folder, unless an earlier write gave a whole value.
  const values = isKind ? earlier : [value, ...earlier];
  return { name: PATH_NAME, values, isWhole: before?.isWhole === true } satisfies LeftName;
}

/** A stack frame of the ops being applied: the ops, the next one, and the script they are. */
interface Frame {
  readonly ops: readonly EnvOp[];
  index: number;
  readonly text: string | undefined;
}

/** What one op does to the names; a script op is applied by the caller. */
function applyOp(op: EnvOp, names: PriorNames, site: ProgramSite): PriorShell {
  if (op.kind === "names") {
    return { names: PriorNames.after(op.own, names), isFolderChanged: false };
  }
  if (op.kind === "rule") {
    return { names: PriorNames.afterRule(op.written, names), isFolderChanged: false };
  }
  if (op.kind === "path") {
    const path = pathAfter(op.folder, names.get(PATH_NAME), site);
    return { names: PriorNames.after(new Map([[PATH_NAME, path]]), names), isFolderChanged: false };
  }
  return { names: undefined, isFolderChanged: false, isSure: false };
}

/** What the environment files hold after ops, from what they held. */
export function applyOps(ops: readonly EnvOp[], prior: PriorShell, reads: EnvReads): PriorShell {
  const site = { folders: ROOT_FOLDERS, programs: reads.files?.programs };
  const stack: Frame[] = [{ ops, index: 0, text: undefined }];
  const active = new Set<string>();
  let state = prior;
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const op = frame.ops[frame.index];
    frame.index += 1;
    if (op === undefined || state.names === undefined) {
      stack.pop();
      active.delete(frame.text ?? "");
    } else if (op.kind === "script" && !active.has(scriptKey(op))) {
      active.add(scriptKey(op));
      stack.push({ ops: scriptOps(op, reads), index: 0, text: scriptKey(op) });
    } else {
      state = applyOp(op.kind === "script" ? OPEN_OP : op, state.names, site);
    }
  }
  return state;
}
