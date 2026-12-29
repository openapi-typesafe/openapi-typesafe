import { type Finding, flagFindings, type Locate, type SiteWords } from "../argument-findings.js";
import { CallerGraph } from "../call-graph/caller-graph.js";
import {
  type CallerReach,
  type ReachedSite,
  siteEdge,
  siteFlags,
  unprovenSummary,
} from "../call-graph/caller-summary.js";
import type { CopyReading } from "../call-graph/parameter-copies.js";
import type { CallerWords } from "../call-graph/parameter-shifts.js";
import { definedAt, owningFunction, textFile } from "../call-graph/shell-bodies.js";
import {
  appendedSlots,
  readSlots,
  readsSplitParameters,
  readsWholeWordsAsFlags,
} from "../call-graph/shell-call-pieces.js";
import { ShellCalls } from "../call-graph/shell-calls.js";
import { NO_OUTER_CALLS, shellGraphSource } from "../call-graph/shell-graph-source.js";
import type { WordReader } from "../call-graph/word-reading.js";
import { closedSet, type OpenEdge, opened, openSet } from "../closed-set.js";
import type { FoundInvocations } from "../shell-invocations/found-invocations.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { callerArgumentsSteps } from "./caller-arguments.js";
import type { GeneratorRun } from "./generator-run.js";
import { setsFieldSeparator } from "./open-names.js";
import { ownParameters, type PositionalSet } from "./positional-sets.js";
import type { ScriptCallerGraph } from "./shell-effects.js";

/**
 * The caller steps of a generator command whose words pass its body's parameters on, from the
 * call graph (docs/architecture/migrate-call-graph.md): the graph gives what reaches the slots the
 * command reads, and this decides. Where every site that passes an old flag is in the script,
 * sure to reach the generator alone, at an exact position and written as it is, its flags are
 * renamed there with the generator's name; else each such site gets a step and keeps the
 * generator's name (caller-groups.ts). A site with words the tool does not see gets a step in
 * both cases: it is only a possible break.
 * The scripts of one manifest are one file: the sites of a script's generator in its other
 * scripts (`"ci": "npm run gen -- -it"`) are renamed with it by the manifest's own migration.
 */

/** The script whose callers are read: its commands, where they are, and its seen runs. */
export interface CallerScript {
  readonly invocations: readonly Invocation[];
  /** The names its loops set, and the holes of its second shells (variable-reach.ts). */
  readonly loopVariables?: CopyReading["loopVariables"];
  readonly holeScopes?: CopyReading["holeScopes"];
  readonly fedScripts?: FoundInvocations["fedScripts"] | undefined;
  readonly locate: Locate;
  /** The project's call graph with this script in it, where its callers are read. */
  readonly graph?: ScriptCallerGraph | undefined;
  /** The findings of each command: a renamed generator name takes its callers' flags along. */
  readonly findings?: ReadonlyMap<Invocation, readonly Finding[]>;
}

/** The caller findings of a generator command, and the caller that keeps its name. */
export interface CallerOutcome {
  readonly findings: readonly Finding[];
  readonly refusal: CallerFlags | undefined;
}

const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
const SPLIT_UNKNOWN: OpenEdge = "open-words";
const DYNAMIC_CALL: OpenEdge = "dynamic-call";
const BLANK_RE = /[ \t\n]/;

const LOCAL_GRAPHS = new WeakMap<readonly Invocation[], ScriptCallerGraph>();

/** The graph of a text read alone: its own calls, and no caller outside it. */
function localGraph(script: CallerScript): ScriptCallerGraph {
  const { invocations, locate, loopVariables = [], holeScopes = [], fedScripts } = script;
  const known = LOCAL_GRAPHS.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const read = { invocations, loopVariables, holeScopes, fedScripts: fedScripts ?? [] };
  const calls = new ShellCalls(read, { path: "", locate, isEditable: true });
  const graph = new CallerGraph(shellGraphSource(() => calls, NO_OUTER_CALLS));
  const local = { graph, calls };
  LOCAL_GRAPHS.set(invocations, local);
  return local;
}

/** Whether the words after the generator at `from` read its body's parameters at all. */
const passesParameters = (invocation: Invocation, from: number, words: WordReader): boolean =>
  [...invocation.lexed.keys()].some(
    (index) => index >= from && words(invocation, index).kind !== "literal",
  );

/**
 * The steps at the command of a generator's own body that gives it other parameters (a `set`, an
 * `eval`); a `shift` gives none. Where its words reach no flag place (flag-places.ts), only the
 * old flags the tool sees count.
 */
function setSteps(set: PositionalSet | undefined, locate: Locate, isFlagPlace: boolean) {
  if (set === undefined || set.isOnlyShift) {
    return [];
  }
  const passed = isFlagPlace ? set.passed : closedSet(set.passed.items);
  return callerArgumentsSteps(set.at, passed, locate);
}

/** How the sites of a reach pass their flags: split into fields, and whether those are known. */
interface SiteReading {
  readonly isSplit: boolean;
  readonly isKnownSplit: boolean;
  readonly start: number;
  /** The file of the script, whose own sites are found at their place. */
  readonly path: string;
}

/** The step of one reached site, at its own place. */
function siteSteps(site: ReachedSite, reading: SiteReading): Finding[] {
  const flags = siteFlags(site, reading.isSplit);
  const isSplitUnknown = reading.isSplit && !reading.isKnownSplit;
  const closed = closedSet(flags);
  const edge = isSplitUnknown ? SPLIT_UNKNOWN : siteEdge(site, reading.isSplit);
  const passed = edge === undefined ? closed : opened(closed, edge);
  const offset = site.path === reading.path ? site.at : reading.start;
  return callerArgumentsSteps(
    offset,
    isSplitUnknown ? openSet(edge as OpenEdge) : passed,
    () => site.location,
  );
}

/** The steps of a reach: one at each site and open edge it lists, each place once. */
function reachSteps(reach: CallerReach, reading: SiteReading): Finding[] {
  const sites = reach.sites.flatMap((site) => siteSteps(site, reading));
  const opens = reach.opens.flatMap(({ location, edge }) =>
    callerArgumentsSteps(reading.start, openSet(edge), () => location),
  );
  const seen = new Set<string>();
  return [...sites, ...opens].filter(({ manualStep }) => {
    const key = JSON.stringify(manualStep);
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}

const hasBlank = (word: ShellWord): boolean => BLANK_RE.test(word.value);

/**
 * Whether the generator command alone reads the words its body gets: the only command of its
 * function that does, or the command a runner appends them to.
 */
function isOnlyReader(invocation: Invocation, { calls }: ScriptCallerGraph): boolean {
  const name = owningFunction(invocation);
  return name === undefined
    ? calls.takesRunnerWords(invocation)
    : calls.isOnlyReader(name, invocation);
}

/** Whether every old flag of the sites is one the tool can rename where it is written. */
const isWrittenPlainly = (sites: readonly ReachedSite[], locate: Locate): boolean =>
  sites.every(({ words }) =>
    words.every((word) => flagFindings(word, locate).every(({ change }) => change !== undefined)),
  );

/** The renames at the sites: of this text, and of the other scripts of its manifest. */
function renameFindings(sites: readonly ReachedSite[], start: number, script: CallerScript) {
  const { path } = (script.graph ?? localGraph(script)).calls;
  const own = sites.filter((site) => site.path === path);
  const others: SiteWords[] = sites.filter((site) => site.path !== path);
  const renames = own.flatMap(({ words }) =>
    words.flatMap((word) => flagFindings(word, script.locate)),
  );
  return others.length === 0 ? renames : [...renames, { offset: start, callerSites: others }];
}

/** What a reach passes on: its old flags as the shell reads them, and the sites that hold one. */
function passedOldFlags({ summary, sites }: CallerReach, isSplit: boolean) {
  const { refusal, isRenamable } = isSplit ? summary.split : summary.whole;
  const flagged = sites.filter((site) => siteFlags(site, isSplit).length > 0);
  return { refusal, isRenamable, flagged };
}

/**
 * The renames of the old flags at the sites that pass one, or undefined where one of them is not
 * sure to reach the generator alone, at an exact place, written as it is in the file (above).
 */
function siteRenames(
  invocation: Invocation,
  passed: ReturnType<typeof passedOldFlags>,
  reading: { readonly script: CallerScript; readonly isSplit: boolean; readonly start: number },
) {
  const { script, isSplit, start } = reading;
  const { flagged } = passed;
  const own = script.findings?.get(invocation) ?? [];
  const graph = script.graph ?? localGraph(script);
  const file = textFile(graph.calls.path);
  const isSure =
    own.some(({ change }) => change?.kind === "command-renamed") &&
    passed.isRenamable &&
    flagged.length > 0 &&
    flagged.every((site) => textFile(site.path) === file) &&
    isOnlyReader(invocation, graph) &&
    readsWholeWordsAsFlags(invocation, graph.calls.words);
  // A split word gives the generator its fields, which a rename of the whole word misses.
  const isWhole =
    !isSplit ||
    (!setsFieldSeparator(script.invocations) &&
      flagged.every(({ words }) => !words.some(hasBlank)));
  return isSure && isWhole && isWrittenPlainly(flagged, script.locate)
    ? renameFindings(flagged, start, script)
    : undefined;
}

/** The site that keeps the generator's name, with the old flags it passes. */
const refusalOf = (site: ReachedSite | undefined, isSplit: boolean): CallerFlags | undefined =>
  site === undefined ? undefined : { location: site.location, flags: siteFlags(site, isSplit) };

/** What the callers of a generator command give the slots its words read. */
function askedReach(
  invocation: Invocation,
  run: GeneratorRun,
  graph: ScriptCallerGraph,
  options: { readonly callerWords: CallerWords; readonly isAppended: boolean },
) {
  const { words } = graph.calls;
  const { callerWords } = options;
  const read = readSlots(invocation, run.program + 1, { callerWords, isEditable: false, words });
  // The value of an alias, or a script a runner runs, reads the words appended after its own.
  const appended = options.isAppended ? appendedSlots(invocation, run.program + 1) : [];
  const own = [...read.slots, ...appended];
  // A command not known to run the generator has no flag place (flag-places.ts).
  const slots = run.isKnown ? own : own.map(({ slot }) => ({ slot, isFlagPlace: false }));
  const asked = graph.graph.reachOf(graph.calls.bodyOf(invocation), slots);
  // A word that may hold the body's words at a place the tool does not know proves no place.
  const summary = read.isExact ? asked.summary : unprovenSummary(asked.summary);
  return { reach: { ...asked, summary }, read };
}

/** The caller findings of one generator command at `program` (above). */
export function graphCallerSteps(
  invocation: Invocation,
  run: GeneratorRun,
  script: CallerScript,
): CallerOutcome {
  const { program, isKnown } = run;
  const graph = script.graph ?? localGraph(script);
  const { words } = graph.calls;
  const isAppended =
    graph.calls.aliasOf(invocation) !== undefined || graph.calls.takesRunnerWords(invocation);
  if (!isAppended && !passesParameters(invocation, program + 1, words)) {
    return { findings: [], refusal: undefined };
  }
  // The command may come from another reading of the text than the graph's: its scopes are its own.
  const text = { invocations: script.invocations, sourced: graph.calls.sourced };
  const { words: callerWords, set } = ownParameters(invocation, text);
  const { reach, read } = askedReach(invocation, run, graph, { callerWords, isAppended });
  const isFlagPlace = isKnown && (isAppended || read.hasFlagPlace);
  const own = setSteps(set, graph.calls.locate, isFlagPlace);
  if (callerWords.kind === "replaced") {
    return { findings: own, refusal: undefined };
  }
  const dynamic = dynamicSteps(invocation, graph, isFlagPlace);
  const isSplit = reach.summary.isSplit || read.isSplit || readsSplitParameters(invocation, words);
  const start = (invocation.words[program] as ShellWord).start;
  const passed = passedOldFlags(reach, isSplit);
  const renames =
    dynamic.length + own.length === 0
      ? siteRenames(invocation, passed, { script, isSplit, start })
      : undefined;
  const renamed = new Set(renames === undefined ? [] : passed.flagged);
  const sites = reach.sites.filter((site) => !renamed.has(site));
  // The step at the body's own change already asks about the words the tool cannot see.
  const left = { ...reach, sites, entry: own.length > 0 ? undefined : reach.entry };
  const steps = leftSteps(left, script, graph, { isSplit, isFlagPlace, start });
  const refusal = renames === undefined ? refusalOf(passed.refusal, isSplit) : undefined;
  return { findings: [...(renames ?? []), ...own, ...steps, ...dynamic], refusal };
}

/** The steps of what a reach leaves unrenamed, and of callers the project does not show. */
function leftSteps(
  left: CallerReach,
  { invocations }: CallerScript,
  { calls: { path, locate } }: ScriptCallerGraph,
  { isSplit, isFlagPlace, start }: { isSplit: boolean; isFlagPlace: boolean; start: number },
): Finding[] {
  // Where the words reach no flag place, only the old flags the tool sees count, however split.
  const isKnownSplit = !isFlagPlace || !setsFieldSeparator(invocations);
  const steps = reachSteps(left, { isSplit, isKnownSplit, start, path });
  // The graph asks for callers it cannot see only at a flag place (caller-pass.ts).
  const unseen = openSet<string>(NO_VISIBLE_CALLER);
  const entry = left.entry === undefined ? [] : callerArgumentsSteps(start, unseen, locate);
  return [...steps, ...entry];
}

/**
 * The steps at the calls through a variable that may run the generator's function. Where its
 * words reach no flag place (flag-places.ts), only the old flags such a call writes count.
 */
function dynamicSteps(invocation: Invocation, graph: ScriptCallerGraph, isFlagPlace: boolean) {
  const functionName = owningFunction(invocation);
  if (functionName === undefined) {
    return [];
  }
  const calls = graph.calls.unresolvedFrom(functionName, definedAt(invocation));
  return calls.flatMap(({ at, passed }) => {
    const given = passed ?? openSet<string>(DYNAMIC_CALL);
    const seen = isFlagPlace ? given : closedSet(given.items);
    return callerArgumentsSteps(at, seen, graph.calls.locate);
  });
}
