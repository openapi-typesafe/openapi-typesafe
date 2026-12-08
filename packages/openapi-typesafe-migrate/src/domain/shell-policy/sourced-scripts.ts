import { folderOf } from "../make-includes.js";
import type { FoundInvocations } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import {
  changesShell,
  OPEN,
  SourcedValues,
  type SourceFiles,
  type Summary,
  textEffect,
} from "./shell-effects.js";
import { changesFolder, type SourceFolders } from "./source-paths.js";
import { sourcedFunctions } from "./sourced-functions.js";

export type { SourceSite } from "./shell-effects.js";

/**
 * The project files that scripts source (`set -a; . ./.env`), read as bash runs them: a source
 * runs the file in the script's own shell, so the sets the file leaves at its end are sets at
 * the source (shell-effects.ts). A file is read once per project and folder list, and what it
 * leaves is kept: every source of it refers to that one effect.
 */

/** What reading a project file gave: its text, no file there, or a file the tool cannot read. */
export type SourcedRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown" };

/**
 * How deep sources of sources are read. Each file's effect holds the names of the files it
 * sources, so a chain of N files costs N times this, not N squared; deeper ones are unknown.
 */
export const MAX_SOURCE_DEPTH = 16;
const PENDING = "pending";
/** Sets the folders of `$0` apart from the run folders in a key; no folder holds a line break. */
const ZERO_MARK = "\n$0";
const MOVED_MARK = "\ncd";
const CUT: Summary = { effect: undefined, isCut: true };
/**
 * Declarations of a sourced file, which are local where the script sources it in a function;
 * a folder change of the file is checked on its own (source-paths.ts).
 */
const DECLARATION_PROGRAMS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);

/** The effects of the project's sourced files, each read once per folder list. */
export class SourcedScripts implements SourceFiles {
  private readonly known = new Map<string, Summary | typeof PENDING>();
  /** The summaries that the depth limit cut, by depth too: they hold at that depth only. */
  private readonly cut = new Map<string, Summary>();
  /** Each file's commands, parsed once whatever folders it is sourced from. */
  private readonly parsed = new Map<string, FoundInvocations | undefined>();
  private readonly readOf: (path: string) => SourcedRead;

  constructor(readOf: (path: string) => SourcedRead) {
    this.readOf = readOf;
  }

  private commandsOf(path: string): FoundInvocations | undefined {
    if (!this.parsed.has(path)) {
      const read = this.readOf(path);
      this.parsed.set(path, read.kind === "read" ? findInvocations(read.text) : undefined);
    }
    return this.parsed.get(path);
  }

  /** The one candidate path that names a file, or undefined: none, several, or one unknown. */
  fileOf(candidates: readonly string[]): string | undefined {
    const reads = candidates.map((path) => ({ path, read: this.readOf(path) }));
    const found = reads.filter(({ read }) => read.kind === "read");
    const isKnown = reads.every(({ read }) => read.kind !== "unknown");
    return isKnown && found.length === 1 ? found[0]?.path : undefined;
  }

  /** What the file at `path` leaves when a script at `depth` sources it from the folders. */
  summaryOf(path: string, from: SourceFolders, depth: number): Summary {
    if (depth > MAX_SOURCE_DEPTH) {
      return CUT;
    }
    const zero = from.zeroFolders === undefined ? [] : [ZERO_MARK, ...from.zeroFolders];
    const moved = from.isMoved === true ? [MOVED_MARK] : [];
    const key = [...from.folders, ...zero, ...moved, path].join("\n");
    const known = this.known.get(key);
    if (known !== undefined) {
      // A file sourced again while it is read is a cycle: bash would read it until it fails.
      return known === PENDING ? OPEN : known;
    }
    const cutKey = `${key}\n${depth}`;
    const cut = this.cut.get(cutKey);
    if (cut !== undefined) {
      return cut;
    }
    this.known.set(key, PENDING);
    const summary = this.summarized(path, from, depth);
    if (summary.isCut) {
      this.known.delete(key);
      this.cut.set(cutKey, summary);
    } else {
      this.known.set(key, summary);
    }
    return summary;
  }

  /** The names a file sets, read at the end of its text as a use there would read them. */
  private summarized(path: string, from: SourceFolders, depth: number): Summary {
    const found = this.commandsOf(path);
    const invocations = found?.invocations ?? [];
    // A function's body runs where a call stands (sourced-functions.ts), not at the source.
    const topLevel = invocations.filter(({ functionName }) => functionName === undefined);
    const isChanging = changesShell(topLevel, DECLARATION_PROGRAMS) || topLevel.some(changesFolder);
    if (found === undefined || isChanging) {
      return OPEN;
    }
    // A sourced file runs in its sourcer's shell: `$0` stays, `BASH_SOURCE` names the file.
    const site = { ...from, scripts: this, ownFolder: folderOf(path) };
    const values = new SourcedValues(site, depth, invocations);
    const functions = new Map([...values.functions, ...sourcedFunctions(found, values.functions)]);
    return { ...textEffect(found, values), functions };
  }
}
