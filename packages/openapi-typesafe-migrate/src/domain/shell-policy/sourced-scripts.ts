import { placedAssignments } from "../appended-assignments.js";
import { commandRoles } from "../command-roles.js";
import { OUTSIDE_VALUE } from "../file-variables.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { changesFolder, sourcedCandidates, sourcedPathWord } from "./source-paths.js";
import type { SourcedEvents, VariableEvent } from "./variable-events.js";
import { endReach } from "./variable-reach.js";

/**
 * The project files that scripts source (`set -a; . ./.env`), read as bash runs them: a source
 * runs the file in the script's own shell, so the sets the file leaves at its end are sets at
 * the source. A file is read once per project and folder, and what it leaves is kept.
 */

/** What reading a project file gave: its text, no file there, or a file the tool cannot read. */
export type SourcedRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown" };

/** One name as a sourced file leaves it at its end. */
interface SourcedName {
  readonly name: string;
  /** The value texts that may be the name's, or undefined where the run gives the value. */
  readonly values: readonly string[] | undefined;
  /** Whether the file's sets give the whole value: the value before the source does not stay. */
  readonly isWhole: boolean;
}

/** What a file leaves, or undefined when it may set any name (code the tool does not read). */
type FileEffect = readonly SourcedName[] | undefined;

/** A file's effect, and whether the depth limit cut a source in it, so it holds only there. */
interface Summary {
  readonly effect: FileEffect;
  readonly isCut: boolean;
}

/**
 * How deep sources of sources are read. Each file's effect holds the names of the files it
 * sources, so a chain of N files costs N times this, not N squared; deeper ones are unknown.
 */
export const MAX_SOURCE_DEPTH = 16;
const PENDING = "pending";
const OPEN: Summary = { effect: undefined, isCut: false };
const CUT: Summary = { effect: undefined, isCut: true };
/**
 * Commands of a sourced file that change more than its variables for the script: a function
 * or a `declare` (local where the script sources it in a function), the end of the file or the
 * script (`return`, `exit`, `exec`); a folder change is checked on its own (source-paths.ts).
 */
const SHELL_CHANGING_PROGRAMS: ReadonlySet<string> = new Set([
  ...["return", "exit", "exec", "local", "declare", "typeset"],
]);

/** Whether a sourced file changes more of the shell than its variables. */
const changesShell = (invocations: readonly Invocation[]): boolean =>
  invocations.some((invocation) => {
    const { words, functionName } = invocation;
    const program = words[commandRoles(words).program ?? -1]?.value ?? "";
    return (
      functionName !== undefined ||
      SHELL_CHANGING_PROGRAMS.has(program) ||
      changesFolder(invocation)
    );
  });

/** Where a script runs: the project's sourced files, and the folders it may run from. */
export interface SourceSite {
  readonly scripts: SourcedScripts;
  readonly folders: readonly string[];
}

/** The effects of the project's sourced files, each read once per folder list. */
export class SourcedScripts {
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
  summaryOf(path: string, folders: readonly string[], depth: number): Summary {
    if (depth > MAX_SOURCE_DEPTH) {
      return CUT;
    }
    const key = [...folders, path].join("\n");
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
    const summary = this.summarized(path, folders, depth);
    if (summary.isCut) {
      this.known.delete(key);
      this.cut.set(cutKey, summary);
    } else {
      this.known.set(key, summary);
    }
    return summary;
  }

  /** The names a file sets, read at the end of its text as a use there would read them. */
  private summarized(path: string, folders: readonly string[], depth: number): Summary {
    const found = this.commandsOf(path);
    if (found === undefined || changesShell(found.invocations)) {
      return OPEN;
    }
    const values = new SourcedValues({ scripts: this, folders }, depth, found.invocations);
    const reached = endReach(found, values.eventsAt);
    if (reached === undefined) {
      return { effect: undefined, isCut: values.isCut };
    }
    const commands = found.invocations.map(({ words }) => words);
    const valueAt = new Map([
      ...placedAssignments(commands).map(({ assignment }) => {
        return [assignment.word.start, assignment.value] as const;
      }),
      ...values.values,
    ]);
    const effect = [...reached].flatMap(([name, sets]) => sourcedName(name, sets, valueAt));
    return { effect, isCut: values.isCut };
  }
}

/** A name as the sets that reach a file's end leave it; nothing where they say nothing. */
function sourcedName(
  name: string,
  sets: readonly number[] | undefined,
  valueAt: ReadonlyMap<number, string>,
): SourcedName[] {
  const own = sets?.filter((offset) => offset !== OUTSIDE_VALUE) ?? [];
  const values = own.map((offset) => valueAt.get(offset));
  const isWhole = sets !== undefined && own.length === sets.length;
  if (sets === undefined || values.includes(undefined)) {
    return [{ name, values: undefined, isWhole: false }];
  }
  return isWhole || own.length > 0 ? [{ name, values: values as string[], isWhole }] : [];
}

/**
 * The sources of one text: the events each gives at the source, and the value texts its sets
 * give, by offsets below OUTSIDE_VALUE, which no place of the text has. A file sourced many
 * times gives its values one set of offsets.
 */
export class SourcedValues {
  readonly values = new Map<number, string>();
  /** Whether the depth limit cut a source of a file this text sources. */
  isCut = false;
  private readonly offsets = new Map<SourcedName, number[]>();
  private next = OUTSIDE_VALUE - 1;
  private readonly site: SourceSite | undefined;
  private readonly depth: number;
  /** Whether the text keeps its folder, so a relative path names one file. */
  private readonly isFolderKept: boolean;

  constructor(site: SourceSite | undefined, depth: number, invocations: readonly Invocation[]) {
    this.site = site;
    this.depth = depth;
    this.isFolderKept = !invocations.some(changesFolder);
  }

  /** The events of a source of a file the tool reads, or undefined for any other command. */
  readonly eventsAt: SourcedEvents = (invocation) => {
    const { site } = this;
    const word = sourcedPathWord(invocation.words);
    const candidates = word && site && sourcedCandidates(word, site.folders);
    const path = this.isFolderKept && candidates ? site?.scripts.fileOf(candidates) : undefined;
    if (site === undefined || path === undefined) {
      return undefined;
    }
    const summary = site.scripts.summaryOf(path, site.folders, this.depth + 1);
    this.isCut ||= summary.isCut;
    return summary.effect?.map((name) => this.eventOf(name, invocation));
  };

  /** The event a name the file leaves gives at the source. */
  private eventOf(sourced: SourcedName, { words, scope, isOnEveryPath }: Invocation) {
    const { name } = sourced;
    const at = words[0]?.start ?? 0;
    if (sourced.values === undefined) {
      return { kind: "end", name, at, scope } satisfies VariableEvent;
    }
    const isSure = isOnEveryPath && sourced.isWhole;
    const values = this.offsetsOf(sourced, sourced.values);
    return { kind: "set", name, at, scope, isSure, values, isLocal: false } satisfies VariableEvent;
  }

  /** The offsets that stand for a name's value texts in this text. */
  private offsetsOf(sourced: SourcedName, texts: readonly string[]): number[] {
    const known = this.offsets.get(sourced);
    if (known !== undefined) {
      return known;
    }
    const offsets = texts.map((text) => {
      const offset = this.next;
      this.next -= 1;
      this.values.set(offset, text);
      return offset;
    });
    this.offsets.set(sourced, offsets);
    return offsets;
  }
}
