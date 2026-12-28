import { type Finding, flagFindings, type Locate, type SiteWords } from "../argument-findings.js";
import { CallerGraph } from "../call-graph/caller-graph.js";
import { ALL_WORDS } from "../call-graph/caller-slots.js";
import type { CallerReach, ReachedSite } from "../call-graph/caller-summary.js";
import type { CopyReading } from "../call-graph/parameter-copies.js";
import { NO_SHIFT, type ParameterShift } from "../call-graph/parameter-shifts.js";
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
import { closedSet, type OpenEdge, opened, openSet, withItems } from "../closed-set.js";
import type { FoundInvocations } from "../shell-invocations/found-invocations.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { callerArgumentsSteps } from "./caller-arguments.js";
import type { GeneratorRun } from "./generator-run.js";
import { setsFieldSeparator } from "./open-names.js";
import { positionalSet, sureShift } from "./positional-sets.js";
import type { ScriptCallerGraph } from "./shell-effects.js";

/**
 * The caller steps of a generator command whose words pass its body's parameters on, from the
 * call graph (docs/architecture/migrate-call-graph.md): the graph gives what reaches the slots the
 * command reads, and this decides. Where every reached site is in the script, sure to reach the
 * generator alone, at an exact position and written as it is, its old flags are renamed there
 * with the generator's name; else each site that passes an old flag or words the tool does not
 * see gets a step, and a site with an old flag keeps the generator's name (caller-groups.ts).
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
 * The steps of a generator command whose body's own `set` or `shift` gives its parameters.
 * Where its words reach no flag place (flag-places.ts), only the old flags the tool sees count.
 */
function setSteps(
  invocation: Invocation,
  script: CallerScript,
  graph: ScriptCallerGraph,
  isFlagPlace: boolean,
) {
  const { invocations } = script;
  const set = positionalSet(invocation, { invocations, sourced: graph.calls.sourced });
  if (set === undefined) {
    return undefined;
  }
  const body = graph.calls.bodyOf(invocation);
  const asked = { slot: ALL_WORDS, isFlagPlace };
  const reached = set.keepsCallerWords ? graph.graph.summaryOf(body, [asked]).flags : [];
  const items = [...new Set([...set.passed.items, ...reached])];
  const passed = isFlagPlace ? withItems(set.passed, items) : closedSet(items);
  return callerArgumentsSteps(set.at, passed, graph.calls.locate);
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
  const flags = reading.isSplit ? site.splitFlags : site.flags;
  const isSplitUnknown = reading.isSplit && !reading.isKnownSplit;
  const closed = closedSet(flags);
  const edge = isSplitUnknown ? SPLIT_UNKNOWN : site.edge;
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

/**
 * The renames of the old flags at the sites of a reach, or undefined where one of them is not
 * sure to reach the generator alone, at an exact place, written as it is in the file (above).
 */
function siteRenames(
  invocation: Invocation,
  reach: CallerReach,
  reading: { readonly script: CallerScript; readonly isSplit: boolean; readonly start: number },
) {
  const { script, isSplit, start } = reading;
  const own = script.findings?.get(invocation) ?? [];
  const { summary, sites } = reach;
  const graph = script.graph ?? localGraph(script);
  const file = textFile(graph.calls.path);
  const isSure =
    own.some(({ change }) => change?.kind === "command-renamed") &&
    sites.length > 0 &&
    summary.isSure &&
    !summary.isCyclic &&
    summary.isExact &&
    summary.isEditable &&
    summary.open === undefined &&
    reach.entry === undefined &&
    sites.every((site) => site.edge === undefined && textFile(site.path) === file) &&
    isOnlyReader(invocation, graph) &&
    readsWholeWordsAsFlags(invocation, graph.calls.words);
  // A split word gives the generator its fields, which a rename of the whole word misses.
  const isWhole =
    !isSplit ||
    (!setsFieldSeparator(script.invocations) && sites.every(({ words }) => !words.some(hasBlank)));
  return isSure && isWhole && isWrittenPlainly(sites, script.locate)
    ? renameFindings(sites, start, script)
    : undefined;
}

/** The site that keeps the generator's name: the first reached one with an old flag. */
function refusalOf(reach: CallerReach, isSplit: boolean): CallerFlags | undefined {
  const site = reach.summary.refusal;
  if (site === undefined) {
    return undefined;
  }
  return { location: site.location, flags: isSplit ? site.splitFlags : site.flags };
}

/** What the callers of a generator command give the slots its words read. */
function askedReach(
  invocation: Invocation,
  run: GeneratorRun,
  graph: ScriptCallerGraph,
  options: { readonly shift: ParameterShift | undefined; readonly isAppended: boolean },
) {
  const { words } = graph.calls;
  const shift = options.shift ?? NO_SHIFT;
  const read = readSlots(invocation, run.program + 1, { shift, isEditable: false, words });
  // The value of an alias, or a script a runner runs, reads the words appended after its own.
  const appended = options.isAppended ? appendedSlots(invocation, run.program + 1) : [];
  const own = [...read.slots, ...appended];
  // A command not known to run the generator has no flag place (flag-places.ts).
  const slots = run.isKnown ? own : own.map(({ slot }) => ({ slot, isFlagPlace: false }));
  const asked = graph.graph.reachOf(graph.calls.bodyOf(invocation), slots);
  // A word that may hold the body's words at a place the tool does not know is never exact.
  const summary = { ...asked.summary, isExact: asked.summary.isExact && read.isExact };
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
  const { invocations } = script;
  const shift = sureShift(invocation, { invocations, sourced: graph.calls.sourced });
  const { reach, read } = askedReach(invocation, run, graph, { shift, isAppended });
  const isFlagPlace = isKnown && (isAppended || read.hasFlagPlace);
  const set = shift === undefined ? setSteps(invocation, script, graph, isFlagPlace) : undefined;
  if (set !== undefined) {
    return { findings: set, refusal: undefined };
  }
  const dynamic = dynamicSteps(invocation, graph, isFlagPlace);
  const isSplit = reach.summary.isSplit || read.isSplit || readsSplitParameters(invocation, words);
  const start = (invocation.words[program] as ShellWord).start;
  const renames =
    dynamic.length === 0 ? siteRenames(invocation, reach, { script, isSplit, start }) : undefined;
  if (renames !== undefined) {
    return { findings: renames, refusal: undefined };
  }
  const isKnownSplit = !setsFieldSeparator(script.invocations);
  const { path, locate } = graph.calls;
  const steps = reachSteps(reach, { isSplit, isKnownSplit, start, path });
  // The graph asks for callers it cannot see only at a flag place (caller-pass.ts).
  const unseen = openSet<string>(NO_VISIBLE_CALLER);
  const entry = reach.entry === undefined ? [] : callerArgumentsSteps(start, unseen, locate);
  return { findings: [...steps, ...entry, ...dynamic], refusal: refusalOf(reach, isSplit) };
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
