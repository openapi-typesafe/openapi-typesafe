import type { DocumentString, DocumentValue } from "./config-documents.js";
import type { ReadScript } from "./github-env-scripts.js";
import { PriorNames, type PriorShell } from "./shell-policy/prior-names.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";
import type { Span } from "./source/span.js";

/**
 * The shells that several command values of a CI file share (ADR-048): the items of a GitLab
 * job's `before_script` and `script` run in one shell, and a GitHub Actions step passes names
 * to the later steps of its job through `$GITHUB_ENV`. Each value is read on its own, with what
 * the values before it leave at its start.
 */

/** The shell text of a value, and the holes in it, whose text the run gives (yaml-scripts.ts). */
export interface ShellText {
  readonly text: string;
  readonly holes: readonly Span[];
}

export type ShellTextOf = (value: DocumentString) => ShellText;

/** What the earlier values of each value's shell leave at its start, by the value's start. */
export type ValuePriors = ReadonlyMap<number, PriorShell>;

/**
 * A file that the YAML file names (a Compose `env_file`), by the path as written: what reading
 * it gave, or undefined where the plan did not read it.
 */
export type ReadFile = (written: string) => SourcedRead | undefined;

/** How a CI file kind shares shells between its command values. */
export interface JobShells {
  priorsOf(
    values: readonly DocumentValue[],
    shellTextOf: ShellTextOf,
    readFile: ReadFile,
    readScript?: ReadScript,
  ): ValuePriors;
}

/** A shell whose start the tool cannot know: any name may be set there. */
export const UNKNOWN_PRIOR: PriorShell = { names: undefined, isFolderChanged: true };

/** Whether a prior holds nothing: no name set and the folder kept. */
const isEmpty = (prior: PriorShell | undefined): boolean =>
  prior === undefined || (prior.names?.isEmpty === true && !prior.isFolderChanged);

/**
 * The priors of a file's values, one per value. A value that two shells run (a YAML alias, a
 * GitLab `!reference`) is read once, so where its shells leave different things at its start,
 * it is unknown there.
 */
export class PriorsByValue {
  private readonly priors = new Map<number, PriorShell>();

  /** Notes that one shell runs `value` after code that leaves `prior`. */
  add(value: DocumentString, prior: PriorShell | undefined): void {
    const known = this.priors.get(value.start);
    if (!this.priors.has(value.start) || known === prior) {
      this.priors.set(value.start, prior ?? EMPTY_PRIOR);
      return;
    }
    this.priors.set(value.start, isEmpty(known) && isEmpty(prior) ? EMPTY_PRIOR : UNKNOWN_PRIOR);
  }

  /** The priors that leave something, by value start. */
  found(): ValuePriors {
    return new Map([...this.priors].filter(([, prior]) => !isEmpty(prior)));
  }
}

const EMPTY_PRIOR: PriorShell = { names: PriorNames.after(new Map()), isFolderChanged: false };

/** What a run of values leaves, each read after the ones before it; each value's prior noted. */
export function priorsAlong(
  run: readonly DocumentValue[],
  start: PriorShell | undefined,
  after: (value: DocumentString, prior: PriorShell | undefined) => PriorShell,
  priors: PriorsByValue,
): PriorShell | undefined {
  let prior = start;
  for (const value of run) {
    if (value.kind !== "scalar") {
      // A value the tool does not read as text (an unread reference) may set any name.
      prior = value.kind === "unread-reference" ? UNKNOWN_PRIOR : prior;
      continue;
    }
    priors.add(value, prior);
    prior = after(value, prior);
  }
  return prior;
}
