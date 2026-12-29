import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { parameterFrame } from "../shell-policy/positional-sets.js";
import type { BodyKey } from "./graph-calls.js";

/**
 * The bodies of the shell front-end of the call graph (shell-calls.ts): their keys, the
 * `sh -c` scripts that are bodies of their own, and the names a call runs a body by.
 */

/** What separates the parts of a body's key; no path or name holds it. */
const SEPARATOR = "\u0000";

/** The kind and parts of a body's key (below). */
export function bodyParts(body: BodyKey): readonly string[] {
  return body.split(SEPARATOR);
}

/** The body of a script's own commands, of a function definition, and of a function's name. */
export const scriptBody = (path: string): BodyKey => `script${SEPARATOR}${path}` as BodyKey;
export const functionBody = (path: string, name: string, at: number): BodyKey =>
  `function${SEPARATOR}${path}${SEPARATOR}${name}${SEPARATOR}${at}` as BodyKey;
/** A function's name in a file: the calls that may run any of its definitions. */
export const nameBody = (path: string, name: string): BodyKey =>
  `name${SEPARATOR}${path}${SEPARATOR}${name}` as BodyKey;

/** The text of an `sh -c` that a command is in, which gets the words after `$0` (held body). */
export const heldBody = (path: string, at: number): BodyKey =>
  `held${SEPARATOR}${path}${SEPARATOR}${at}` as BodyKey;

/** The value of an alias, which gets the words of each use of the alias after its own. */
export const aliasBody = (path: string, name: string): BodyKey =>
  `alias${SEPARATOR}${path}${SEPARATOR}${name}` as BodyKey;

/** A package.json script, run by a package manager with the words of each call appended. */
export const manifestBody = (manifest: string, name: string): BodyKey =>
  `manifest${SEPARATOR}${manifest}${SEPARATOR}${name}` as BodyKey;

/** A recipe of a justfile, by where its header starts: two may have one name (`[linux]`). */
export const recipeBody = (justfile: string, start: number): BodyKey =>
  `recipe${SEPARATOR}${justfile}${SEPARATOR}${start}` as BodyKey;

/** The hub of the just calls that name a recipe the tool does not see: each may be the one. */
export const anyRecipeBody = (justfile: string): BodyKey =>
  `any-recipe${SEPARATOR}${justfile}` as BodyKey;

/** The hub of the just calls that name a recipe in a justfile the tool does not know. */
export const namedRecipeBody = (name: string): BodyKey =>
  `named-recipe${SEPARATOR}${name}` as BodyKey;

/** What separates a manifest's path from a script's name in the path of the script's text. */
const SCRIPT_TEXT_SEPARATOR = "\u0001";

/** The path a package.json script's text is read at: its functions get keys of their own. */
export const scriptTextPath = (manifest: string, name: string): string =>
  `${manifest}${SCRIPT_TEXT_SEPARATOR}${name}`;

/** The path a shell run of a recipe is read at, by where it starts in the justfile. */
export const recipeTextPath = (justfile: string, at: number): string =>
  `${justfile}${SCRIPT_TEXT_SEPARATOR}${at}`;

/**
 * The project file a text at `path` is in: the manifest of a script's text, the
 * justfile of a recipe's, else the file.
 */
export const textFile = (path: string): string => path.split(SCRIPT_TEXT_SEPARATOR, 1)[0] ?? path;

/**
 * The hub of the calls that run an expanded script name (`npm run "$S"`, `run-p "types:*"`):
 * each script it may name is run from there, so those calls are read once for all of them.
 */
export const patternBody = (manifest: string, pattern: string): BodyKey =>
  `pattern${SEPARATOR}${manifest}${SEPARATOR}${pattern}` as BodyKey;

/** `-c`, or options with `c` among them (`-ec`): the next word is the script. */
const SCRIPT_OPTION_RE = /^-[a-bd-z]*c[a-z]*$/;

/** The `sh -c` command whose script word holds `inner`, and where that word starts. */
export interface HeldScript {
  readonly command: Invocation;
  /** The index of the script word in the command. */
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** The `sh -c` script words of a text's commands. */
export function heldScripts(invocations: readonly Invocation[]): HeldScript[] {
  return invocations.flatMap((command) =>
    command.words.flatMap((word, index) =>
      index > 0 && SCRIPT_OPTION_RE.test(command.words[index - 1]?.value ?? "")
        ? [{ command, index, start: word.start, end: word.end }]
        : [],
    ),
  );
}

/** The innermost `sh -c` script that holds a command: a script of a script reads its own words. */
export function innermostHeld(held: readonly HeldScript[], { words }: Invocation) {
  const at = words[0]?.start ?? -1;
  return held
    .filter((one) => one.start <= at && at < one.end && one.command.words !== words)
    .reduce<HeldScript | undefined>(
      (inner, one) => (inner === undefined || one.start > inner.start ? one : inner),
      undefined,
    );
}

/** Where the body of the function a command runs in starts; 0 outside a function. */
export function definedAt({ scope }: Invocation): number {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "function") {
      return at.span.start;
    }
  }
  return 0;
}

/**
 * The function whose callers give a command its parameters: the owner of its frame, through
 * subshells and `$( )` (`f() { x=$(gen "$@"); }`), never past an `sh -c` script.
 */
export function owningFunction({ scope }: Invocation): string | undefined {
  const { owner } = parameterFrame(scope);
  return owner.kind === "function" ? owner.name : undefined;
}

/** Whether a command is in the body of a function, which runs when the function runs. */
export const isInFunction = (invocation: Invocation): boolean => definedAt(invocation) > 0;

/** A last segment of a path: no blank, no expansion. */
const SEGMENT_RE = /^[^\s$`]+$/;

/** The last segment of the path a word names, if its end is written as it is: `$D/gen.sh`. */
export function namedSegment(value: string): string | undefined {
  const segment = value.slice(value.lastIndexOf("/") + 1);
  return SEGMENT_RE.test(segment) ? segment : undefined;
}
