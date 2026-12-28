import { graphComponents } from "../graph-components.js";
import { folderOf } from "../make-includes.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { takesOverBuiltin } from "./builtin-replacements.js";
import { BUILTIN_WRITES } from "./builtin-writes.js";
import { folderTimeline } from "./folder-timeline.js";
import { LayeredFunctions } from "./function-tables.js";
import { GluedSignatures } from "./glued-flags.js";
import type { ProgramFolders } from "./search-path.js";
import {
  changesShell,
  OPEN,
  SourcedValues,
  type SourceFiles,
  type Summary,
  textEffect,
} from "./shell-effects.js";
import { changesFolder, isSourceCommand, type SourceFolders } from "./source-paths.js";
import { sourceTarget } from "./source-targets.js";
import { type CycleFiles, cycleSummaries } from "./sourced-cycles.js";
import { sourcedFunctions } from "./sourced-functions.js";
import { isFileReturn, returnEnds } from "./sourced-returns.js";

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

/** A file sourced from some folders: its key, path and folders. */
interface SourcedNode {
  readonly key: string;
  readonly path: string;
  readonly from: SourceFolders;
}

/** Sets the folders of `$0` apart from the run folders in a key; no folder holds a line break. */
const ZERO_MARK = "\n$0";
const MOVED_MARK = "\ncd";
/**
 * Declarations of a sourced file, which are local where the script sources it in a function;
 * a folder change of the file is checked on its own (source-paths.ts).
 */
const DECLARATION_PROGRAMS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);

const byStart = (left: Invocation, right: Invocation): number =>
  (left.words[0]?.start ?? 0) - (right.words[0]?.start ?? 0);

/** The key of a file sourced from some folders. */
function nodeOf(path: string, from: SourceFolders): SourcedNode {
  const zero = from.zeroFolders === undefined ? [] : [ZERO_MARK, ...from.zeroFolders];
  const moved = from.isMoved === true ? [MOVED_MARK] : [];
  return { key: [...from.folders, ...zero, ...moved, path].join("\n"), path, from };
}

/**
 * The effects of the project's sourced files, each read once per folder list. The files a
 * source reaches are read bottom-up over the strongly connected components of the source graph
 * (graph-components.ts), with no limit on its depth: a file's sources are read before it, and a
 * source of a file in the same cycle is open, as bash would read the cycle until it fails. So a
 * file's effect does not depend on which file of a cycle a script sources first, and a chain of
 * any length is read with no deep recursion.
 */
export class SourcedScripts implements SourceFiles {
  private readonly known = new Map<string, Summary>();
  private readonly signatures = new GluedSignatures();
  /** Each file's commands, parsed once whatever folders it is sourced from. */
  private readonly parsed = new Map<string, FoundInvocations | undefined>();
  private readonly readOf: (path: string) => SourcedRead;
  /** The project's files a PATH folder may hold, which the class of a PATH value reads. */
  private readonly programs: ProgramFolders | undefined;

  constructor(readOf: (path: string) => SourcedRead, programs?: ProgramFolders) {
    this.readOf = readOf;
    this.programs = programs;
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

  /** What the file at `path` leaves when a script sources it from the folders. */
  summaryOf(path: string, from: SourceFolders): Summary {
    const start = nodeOf(path, from);
    const known = this.known.get(start.key);
    if (known !== undefined) {
      return known;
    }
    const nodes = new Map([[start.key, start]]);
    const targetsOf = (key: string): string[] => {
      const node = nodes.get(key);
      const targets = node === undefined || this.known.has(key) ? [] : this.targetsOf(node);
      for (const target of targets) {
        nodes.set(target.key, target);
      }
      return targets.map((target) => target.key);
    };
    const { components } = graphComponents([start.key], targetsOf);
    for (const component of components) {
      this.readComponent(
        component.map((key) => nodes.get(key) as SourcedNode),
        targetsOf,
      );
    }
    return this.known.get(start.key) ?? OPEN;
  }

  /**
   * Read the files of one component, whose sources outside it are read. A cycle runs only as
   * long as a guard lets it (`[ -n "$X" ] || . ./b.sh`), so its files are read again until what
   * each leaves no longer changes (sourced-cycles.ts): first with each source in the cycle
   * leaving nothing, then with what the round before found.
   */
  private readComponent(nodes: readonly SourcedNode[], targetsOf: (key: string) => string[]) {
    const [first] = nodes;
    const isCycle =
      nodes.length > 1 || (first !== undefined && targetsOf(first.key).includes(first.key));
    if (!isCycle) {
      for (const node of nodes) {
        this.known.set(node.key, this.summarized(node));
      }
      return;
    }
    const targets = nodes.map((node) => [...new Set(targetsOf(node.key))]);
    const found = cycleSummaries(this.cycleFiles(nodes, targets));
    for (const [index, node] of nodes.entries()) {
      this.known.set(node.key, found[index] ?? OPEN);
    }
  }

  /**
   * The files of a cycle as sourced-cycles.ts reads them: a file is read with what the files of
   * the cycle it sources leave so far, set as their summaries, and those of other files known.
   */
  private cycleFiles(nodes: readonly SourcedNode[], targets: readonly string[][]): CycleFiles {
    const indexOf = new Map(nodes.map((node, index) => [node.key, index]));
    const sourcers = nodes.map((): number[] => []);
    targets.forEach((keys, index) => {
      for (const key of keys) {
        sourcers[indexOf.get(key) ?? -1]?.push(index);
      }
    });
    return {
      size: nodes.length,
      sourcersOf: (index) => sourcers[index] ?? [],
      read: (index, summaries) => {
        for (const key of targets[index] ?? []) {
          const at = indexOf.get(key);
          if (at !== undefined) {
            this.known.set(key, summaries[at] ?? OPEN);
          }
        }
        return this.summarized(nodes[index] as SourcedNode);
      },
    };
  }

  /** The files a file's source commands read, from the folders it runs in there. */
  private targetsOf({ path, from }: SourcedNode): SourcedNode[] {
    const invocations = this.commandsOf(path)?.invocations ?? [];
    const sources = invocations.filter(({ words }) => isSourceCommand(words));
    if (sources.length === 0) {
      return [];
    }
    const site = {
      ...from,
      ownFolder: folderOf(path),
      fileOf: (paths: readonly string[]) => this.fileOf(paths),
    };
    const foldersAt = folderTimeline(invocations, site, false);
    return sources.flatMap((invocation) => {
      const target = sourceTarget(invocation, site, foldersAt);
      return target === undefined ? [] : [nodeOf(target.path, target.from)];
    });
  }

  /** The names a file sets, read at the end of its text as a use there would read them. */
  private summarized({ path, from }: SourcedNode): Summary {
    const found = this.commandsOf(path);
    const invocations = found?.invocations ?? [];
    // A function's body runs where a call stands (sourced-functions.ts), not at the source.
    const topLevel = invocations.filter(({ functionName }) => functionName === undefined);
    // A `return` of the file gives control back with the names it has there (sourced-returns.ts).
    const returns = topLevel.filter(isFileReturn).sort(byStart);
    const others = topLevel.filter((invocation) => !isFileReturn(invocation));
    const isChanging = changesShell(others, DECLARATION_PROGRAMS) || topLevel.some(changesFolder);
    // Its aliases may take over a builtin that the script's later commands name (`shift`).
    if (found === undefined || isChanging || takesOverBuiltin(invocations, BUILTIN_WRITES)) {
      return OPEN;
    }
    // A sourced file runs in its sourcer's shell: `$0` stays, `BASH_SOURCE` names the file.
    const site = { ...from, scripts: this, ownFolder: folderOf(path) };
    const values = new SourcedValues(site, invocations);
    const own = sourcedFunctions(found, values.functions);
    const functions = new LayeredFunctions(own, [values.functions]);
    const pathSite = {
      folders: from.folders,
      programs: this.programs,
      signatures: this.signatures,
    };
    return { ...textEffect(found, values, pathSite, returnEnds(returns)), functions };
  }
}
