import { placedAssignments } from "../appended-assignments.js";
import { commandRoles } from "../command-roles.js";
import { OUTSIDE_VALUE } from "../file-variables.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { type FoldersAt, folderTimeline } from "./folder-timeline.js";
import { callerEvents, type FunctionCallers } from "./function-caller-events.js";
import { LayeredEffect } from "./layered-effect.js";
import {
  type EffectNames,
  effectMap,
  type LeftName,
  PriorNames,
  type PriorShell,
} from "./prior-names.js";
import type { CallerSite } from "./script-run-flags.js";
import type { ProgramFolders, ProgramSite, SearchPathChange } from "./search-path.js";
import { changesFolder, isSourceCommand, type SourceFolders } from "./source-paths.js";
import { sourceTarget } from "./source-targets.js";
import type { FunctionNames, FunctionTable } from "./sourced-functions.js";
import { TEXT_END, TextValues } from "./text-values.js";
import type {
  EndEvent,
  SetEvent,
  SourcedEffect,
  SourcedPlace,
  VariableEvent,
} from "./variable-events.js";
import { endReach } from "./variable-reach.js";

/**
 * What a shell text leaves for the code that runs after it in the same shell: a sourced file
 * for the script that sources it (sourced-scripts.ts), and the earlier items of a CI job for
 * the later ones (GitLab `before_script` and `script`). Each name keeps the value texts the
 * sets that reach the text's end give, read as a use there would read them.
 */

export type { LeftName, PriorShell } from "./prior-names.js";

/**
 * What a text leaves, by name, or undefined when it may set any name (code the tool does not
 * read). One map per text, which every place that runs the text after refers to.
 */
export type TextEffect = EffectNames | undefined;

/** What a file leaves at its end. */
export interface Summary {
  readonly effect: TextEffect;
  /** The functions the file defines, its sourced files' too (sourced-functions.ts). */
  readonly functions?: FunctionTable;
}

export const OPEN: Summary = { effect: undefined };

/** The project files a script may source, and what each leaves (sourced-scripts.ts). */
export interface SourceFiles {
  fileOf(candidates: readonly string[]): string | undefined;
  summaryOf(path: string, from: SourceFolders): Summary;
}

/** Where a script runs: the project's sourced files, and the folders it may run from. */
/** The places of the project that run a script, and that call a function of it by name. */
export interface ScriptCallerSites {
  readonly runs: () => readonly CallerSite[];
  readonly ofFunction: (name: string) => readonly CallerSite[];
}

export interface SourceSite extends SourceFolders {
  readonly scripts: SourceFiles;
  /** The project's files the shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders;
  /** What the PATH the shell starts with does to the generator's name (direnv-path.ts). */
  readonly startPath?: SearchPathChange | undefined;
  /** What reaches the calls of the script's functions, where all callers are known. */
  readonly callers?: FunctionCallers;
  /** Whether a file that sources the script, up its chain, or a CI file that does, uses a name. */
  readonly isUsedBySourcers?: (name: string) => boolean;
  /** The places of the project that run the script or call its functions (script-run-flags.ts). */
  readonly callerSites?: ScriptCallerSites;
}

/**
 * Commands that change more of the shell than its variables for the code after the text: a
 * function, which a later call runs, and the end of the text or the shell (`return`, `exit`,
 * `exec`). A sourced file adds the declarations (sourced-scripts.ts).
 */
const SHELL_ENDING_PROGRAMS: ReadonlySet<string> = new Set(["return", "exit", "exec"]);

/** Whether a text changes more of the shell than its variables, by the programs `others` adds. */
export const changesShell = (
  invocations: readonly Invocation[],
  others: ReadonlySet<string> = SHELL_ENDING_PROGRAMS,
): boolean =>
  invocations.some(({ words, functionName }) => {
    const program = words[commandRoles(words).program ?? -1]?.value ?? "";
    return functionName !== undefined || SHELL_ENDING_PROGRAMS.has(program) || others.has(program);
  });

/**
 * What a parsed text leaves at its ends, its sources read through `values`: its end, or where a
 * sourced file returns (sourced-scripts.ts). A file that sources one other file on every path
 * leaves that file's names under its own (`LayeredEffect`), which holds only at its end: a
 * text that also returns earlier leaves each name as it is at each end, the file's too.
 */
export function textEffect(
  found: FoundInvocations,
  values: SourcedValues,
  site: ProgramSite,
  ends: readonly number[] = TEXT_END,
): Summary {
  const reach = endReach(found, values, ends === TEXT_END);
  if (reach === undefined) {
    return OPEN;
  }
  const commands = found.invocations.map(({ words }) => words);
  const placed = new Map(
    placedAssignments(commands).map(({ assignment }) => {
      return [assignment.word.start, assignment.value] as const;
    }),
  );
  const valueAt = (offset: number) => placed.get(offset) ?? values.values.get(offset);
  const text = new TextValues(reach, valueAt, site);
  const effect = new Map<string, LeftName>();
  for (const name of reach.names) {
    const left = text.nameAtEnd(name, ends);
    if (left !== undefined) {
      effect.set(name, left);
    }
  }
  const { layer } = reach;
  return {
    effect: layer === undefined ? effect : new LayeredEffect(effect, new Set(reach.names), layer),
  };
}

/**
 * What the earlier texts of a shell and then `text` leave (the items of a CI job, in order):
 * each item is read once, with what the items before it leave at its start. The job runs in the
 * project's root, where `programs` are the project's files a PATH folder may hold.
 */
export function priorShellAfter(
  text: string,
  prior: PriorShell | undefined,
  programs: ProgramFolders | undefined,
): PriorShell {
  const found = findInvocations(text);
  const isFolderChanged = prior?.isFolderChanged === true || found.invocations.some(changesFolder);
  const values = new SourcedValues(undefined, found.invocations, prior);
  const site = { folders: NO_SITE_FOLDERS.folders, programs };
  const own = changesShell(found.invocations) ? undefined : textEffect(found, values, site).effect;
  const names = own === undefined ? undefined : PriorNames.after(effectMap(own), prior?.names);
  return { names, isFolderChanged };
}

/** The folders of a text read without a site: the project's root. */
const NO_SITE_FOLDERS = { folders: [""] };

/** The scope a text's commands start in: the root of the first command's scopes. */
function rootScope(invocations: readonly Invocation[]): CommandScope | undefined {
  let root = invocations[0]?.scope;
  for (let scope = root && parentOf(root); scope !== undefined; scope = parentOf(scope)) {
    root = scope;
  }
  return root;
}

/**
 * The sources of one text, and what the earlier texts of its shell leave at its start: the
 * effect each gives, one object per text however many times it runs, and the value texts of
 * the names a use reads, by offsets below OUTSIDE_VALUE, which no place of the text has. A
 * name's offsets are made when a use first reads it, so the other names cost the text nothing.
 */
export class SourcedValues {
  readonly values = new Map<number, string>();
  /** What the earlier texts of the shell leave, as events at the text's start. */
  readonly startEvents: readonly VariableEvent[];
  /** Whether the project's scripts are the known callers of a function of the text. */
  readonly isCalledOutside: (functionName: string) => boolean;
  private readonly effects = new Map<Pick<PriorNames, "get">, SourcedEffect>();
  private readonly offsets = new Map<LeftName, number[]>();
  private next = OUTSIDE_VALUE - 1;
  private readonly site: SourceSite | undefined;
  /** The functions that the text's sources define, by name. */
  readonly functions: ReadonlyMap<string, FunctionNames>;
  /** The folders the shell may be in at each command, where a relative path starts. */
  private readonly foldersAt: FoldersAt;

  constructor(
    site: SourceSite | undefined,
    invocations: readonly Invocation[],
    prior?: PriorShell,
  ) {
    this.site = site;
    const isMoved = prior?.isFolderChanged === true;
    this.foldersAt = folderTimeline(invocations, site ?? NO_SITE_FOLDERS, isMoved);
    this.isCalledOutside = (name) => site?.callers?.(name) !== undefined;
    this.startEvents = [
      ...this.priorEvents(prior, rootScope(invocations)),
      ...callerEvents(invocations, site?.callers, (names) => this.effectOf(names, () => [])),
    ];
    this.functions = this.sourcedFunctions(invocations);
  }

  /**
   * The events of a source of a file the tool reads, and of a call of a function such a file
   * defines; undefined for any other command.
   */
  readonly eventsAt = (invocation: Invocation): VariableEvent[] | undefined => {
    if (!isSourceCommand(invocation.words)) {
      return this.callEvents(invocation);
    }
    const summary = this.summaryAt(invocation);
    if (summary?.effect === undefined) {
      return undefined;
    }
    const { words, scope, isOnEveryPath } = invocation;
    const names = summary.effect;
    const effect = this.effectOf(names, () => names.keys(), names);
    const at = words[0]?.start ?? 0;
    return [{ kind: "sourced", at, scope, isSure: isOnEveryPath, effect }];
  };

  /** What the file a source reads leaves, or undefined for a path that names no one file. */
  private summaryAt(invocation: Invocation): Summary | undefined {
    const { site } = this;
    if (site === undefined) {
      return undefined;
    }
    const fileOf = (candidates: readonly string[]) => site.scripts.fileOf(candidates);
    const target = sourceTarget(invocation, { ...site, fileOf }, this.foldersAt);
    return target === undefined ? undefined : site.scripts.summaryOf(target.path, target.from);
  }

  /**
   * The functions that the text's sources define, wherever a call stands: a name two files
   * define differently may set any name.
   */
  private sourcedFunctions(invocations: readonly Invocation[]): Map<string, FunctionNames> {
    const functions = new Map<string, FunctionNames>();
    for (const invocation of invocations.filter(({ words }) => isSourceCommand(words))) {
      for (const [name, names] of this.summaryAt(invocation)?.functions ?? []) {
        const isOther = functions.has(name) && functions.get(name) !== names;
        functions.set(name, isOther ? undefined : names);
      }
    }
    return functions;
  }

  /** The events of a call of a sourced file's function: the names its body may set. */
  private callEvents(invocation: Invocation): VariableEvent[] | undefined {
    const { words, scope } = invocation;
    const callee = words[commandRoles(words).program ?? -1]?.value;
    if (callee === undefined || !this.functions.has(callee)) {
      return undefined;
    }
    const names = this.functions.get(callee);
    const at = words[0]?.start ?? 0;
    if (names === undefined) {
      return [{ kind: "source", at, scope }];
    }
    const effect = this.effectOf(names, () => names.keys());
    return [{ kind: "sourced", at, scope, isSure: invocation.isOnEveryPath, effect }];
  }

  /** What the earlier texts leave, at the start of the text's own scope. */
  private priorEvents(prior: PriorShell | undefined, scope: CommandScope | undefined) {
    if (prior === undefined || scope === undefined) {
      return [];
    }
    const at = 0;
    const isSure = prior.isSure !== false;
    const { names } = prior;
    // The earlier texts' names stay in their layers: the text's end reports only its own.
    return names === undefined
      ? [{ kind: "source", at, scope } satisfies VariableEvent]
      : [{ kind: "sourced", at, scope, isSure, effect: this.effectOf(names, () => []) } as const];
  }

  /** Whether a text read before this one's commands (sourced, earlier) leaves a value of a name. */
  readonly leavesValue = (name: string): boolean =>
    [...this.effects.keys()].some((names) => names.get(name)?.values !== undefined);

  /** The effect of a text's names in this text, made once per text. */
  private effectOf(
    names: Pick<PriorNames, "get">,
    namesSet: () => Iterable<string>,
    left?: EffectNames,
  ): SourcedEffect {
    const known = this.effects.get(names);
    if (known !== undefined) {
      return known;
    }
    const effect: SourcedEffect = {
      has: (name) => names.get(name) !== undefined,
      names: namesSet,
      eventAt: (name, place) => this.eventOf(names.get(name), name, place),
      ...(left === undefined ? {} : { left }),
    };
    this.effects.set(names, effect);
    return effect;
  }

  /** The event a name the text leaves gives at a place; a name it does not leave ends there. */
  private eventOf(left: LeftName | undefined, name: string, place: SourcedPlace) {
    const { at, scope } = place;
    if (left?.values === undefined) {
      return { kind: "end", name, at, scope } satisfies EndEvent;
    }
    const isSure = place.isSure && left.isWhole;
    const values = this.offsetsOf(left, left.values);
    return { kind: "set", name, at, scope, isSure, values, isLocal: false } satisfies SetEvent;
  }

  /** The offsets that stand for a name's value texts in this text. */
  private offsetsOf(left: LeftName, texts: readonly string[]): number[] {
    const known = this.offsets.get(left);
    if (known !== undefined) {
      return known;
    }
    const offsets = texts.map((text) => {
      const offset = this.next;
      this.next -= 1;
      this.values.set(offset, text);
      return offset;
    });
    this.offsets.set(left, offsets);
    return offsets;
  }
}
