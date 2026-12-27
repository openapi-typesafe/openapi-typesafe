import { type Finding, flagFindings, type Locate } from "../argument-findings.js";
import { CallerGraph } from "../call-graph/caller-graph.js";
import { ALL_WORDS } from "../call-graph/caller-slots.js";
import type { CallerReach, ReachedSite } from "../call-graph/caller-summary.js";
import {
  forwardOf,
  readSlots,
  readsSplitParameters,
  readsWholeWordsAsFlags,
} from "../call-graph/shell-call-pieces.js";
import { definedAt, ShellCalls } from "../call-graph/shell-calls.js";
import { NO_OUTER_CALLS, shellGraphSource } from "../call-graph/shell-graph-source.js";
import { closedSet, type OpenEdge, opened, openSet, withItems } from "../closed-set.js";
import { GENERATOR_VALUE_OPTIONS } from "../generator-options.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { callerArgumentsSteps } from "./caller-arguments.js";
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
 */

/** The script whose callers are read: its commands, where they are, and its seen runs. */
export interface CallerScript {
  readonly invocations: readonly Invocation[];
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
const OPTION_PREFIX = "-";
const BLANK_RE = /[ \t\n]/;

const LOCAL_GRAPHS = new WeakMap<readonly Invocation[], ScriptCallerGraph>();

/** The graph of a text read alone: its own calls, and no caller outside it. */
function localGraph({ invocations, locate }: CallerScript): ScriptCallerGraph {
  const known = LOCAL_GRAPHS.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const calls = new ShellCalls(invocations, { path: "", locate, isEditable: true });
  const graph = new CallerGraph(shellGraphSource(() => calls, NO_OUTER_CALLS));
  const local = { graph, calls };
  LOCAL_GRAPHS.set(invocations, local);
  return local;
}

/**
 * Whether the words after the generator pass its body's parameters on. For callers the tool
 * does not see (`isUnseen`), a numbered parameter is a flag only where a flag can stand: not the
 * value of an option that takes one (`-o "$2"`), nor the spec (`openapi-typescript "$1"`).
 */
export function passesParameters(invocation: Invocation, from: number, isUnseen: boolean) {
  let isValue = false;
  let isSpecSeen = false;
  for (const [index, word] of invocation.lexed.entries()) {
    const value = invocation.words[index]?.value ?? "";
    const forward = index < from ? undefined : forwardOf(invocation.script.text, word.parts);
    const isNumbered = forward?.slot.kind === "at" && !forward.isHole;
    if (forward !== undefined && (!isNumbered || !isUnseen || (!isValue && isSpecSeen))) {
      return true;
    }
    if (index >= from) {
      isSpecSeen ||= !isValue && !value.startsWith(OPTION_PREFIX);
      isValue = GENERATOR_VALUE_OPTIONS.has(value);
    }
  }
  return false;
}

/** The steps of a generator command whose body's own `set` gives its parameters. */
function setSteps(invocation: Invocation, script: CallerScript, graph: ScriptCallerGraph) {
  const set = positionalSet(invocation, script.invocations);
  if (set === undefined) {
    return undefined;
  }
  const body = graph.calls.bodyOf(invocation);
  const reached = set.keepsCallerWords ? graph.graph.summaryOf(body, [ALL_WORDS]).flags : [];
  const passed = withItems(set.passed, [...new Set([...set.passed.items, ...reached])]);
  return callerArgumentsSteps(set.at, passed, script.locate);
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
 * The renames of the old flags at the sites of a reach, or undefined where one of them is not
 * sure to reach the generator alone, at an exact place, written as it is in the script (above).
 */
function siteRenames(invocation: Invocation, reach: CallerReach, script: CallerScript) {
  const name = invocation.functionName;
  const own = script.findings?.get(invocation) ?? [];
  const { summary, sites } = reach;
  const graph = script.graph ?? localGraph(script);
  const isSure =
    name !== undefined &&
    own.some(({ change }) => change?.kind === "command-renamed") &&
    sites.length > 0 &&
    summary.isSure &&
    !summary.isCyclic &&
    summary.isExact &&
    summary.isEditable &&
    summary.open === undefined &&
    reach.entry === undefined &&
    sites.every((site) => site.edge === undefined && site.path === graph.calls.path) &&
    graph.calls.isOnlyReader(name, invocation) &&
    readsWholeWordsAsFlags(invocation.words);
  // A split word gives the generator its fields, which a rename of the whole word misses.
  const isSplit = summary.isSplit || readsSplitParameters(invocation.words);
  const isWhole =
    !isSplit ||
    (!setsFieldSeparator(script.invocations) && sites.every(({ words }) => !words.some(hasBlank)));
  if (!isSure || !isWhole) {
    return undefined;
  }
  const findings = sites.flatMap(({ words }) =>
    words.flatMap((word) => flagFindings(word, script.locate)),
  );
  return findings.some((finding) => finding.change === undefined) ? undefined : findings;
}

/** The site that keeps the generator's name: the first reached one with an old flag. */
function refusalOf(reach: CallerReach, isSplit: boolean): CallerFlags | undefined {
  const site = reach.summary.refusal;
  if (site === undefined) {
    return undefined;
  }
  return { location: site.location, flags: isSplit ? site.splitFlags : site.flags };
}

/** The caller findings of one generator command at `program` (above). */
export function graphCallerSteps(
  invocation: Invocation,
  program: number,
  script: CallerScript,
): CallerOutcome {
  if (!passesParameters(invocation, program + 1, false)) {
    return { findings: [], refusal: undefined };
  }
  const graph = script.graph ?? localGraph(script);
  const shift = sureShift(invocation, script.invocations);
  const set = shift === undefined ? setSteps(invocation, script, graph) : undefined;
  if (set !== undefined) {
    return { findings: set, refusal: undefined };
  }
  const slots = readSlots(invocation, program + 1, shift ?? 0);
  const reach = graph.graph.reachOf(graph.calls.bodyOf(invocation), slots);
  const dynamic = dynamicSteps(invocation, graph, script);
  const renames = dynamic.length === 0 ? siteRenames(invocation, reach, script) : undefined;
  if (renames !== undefined) {
    return { findings: renames, refusal: undefined };
  }
  const isSplit = reach.summary.isSplit || readsSplitParameters(invocation.words);
  const start = (invocation.words[program] as ShellWord).start;
  const isKnownSplit = !setsFieldSeparator(script.invocations);
  const { path } = graph.calls;
  const steps = reachSteps(reach, { isSplit, isKnownSplit, start, path });
  const isUnseen = reach.entry !== undefined && passesParameters(invocation, program + 1, true);
  const unseen = openSet<string>(NO_VISIBLE_CALLER);
  const entry = isUnseen ? callerArgumentsSteps(start, unseen, script.locate) : [];
  return { findings: [...steps, ...entry, ...dynamic], refusal: refusalOf(reach, isSplit) };
}

/** The steps at the calls through a variable that may run the generator's function. */
function dynamicSteps(invocation: Invocation, graph: ScriptCallerGraph, script: CallerScript) {
  const { functionName } = invocation;
  if (functionName === undefined) {
    return [];
  }
  const calls = graph.calls.unresolvedFrom(functionName, definedAt(invocation));
  return calls.flatMap(({ at, passed }) =>
    callerArgumentsSteps(at, passed ?? openSet("dynamic-call"), script.locate),
  );
}
