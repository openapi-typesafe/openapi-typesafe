import type { StepFiles } from "./ci-step-files.js";
import type { DocumentString, DocumentValue } from "./config-documents.js";
import type { JobShells, ValuePriors } from "./job-shells.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import type { SourceSite } from "./shell-policy/shell-effects.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";
import type { VariableReferences } from "./yaml-environments.js";
import { yamlScript } from "./yaml-scripts.js";

/** What the shells of a YAML file's command values are read with, besides their own text. */
export interface ShellSources {
  readonly jobShells?: JobShells;
  /** The files its Compose `env_file` keys name, read, by the path as written. */
  readonly envFiles?: ReadonlyMap<string, SourcedRead>;
  /** The project's files the shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
  /** The project's scripts, which a CI step may run (github-env-scripts.ts). */
  readonly stepFiles?: StepFiles | undefined;
  /** The project files a command may source, read from the project's root. */
  readonly sourced?: SourceSite | undefined;
}

/** What the shells of the command values share. */
export interface ValueShells {
  /** What the earlier values of each one's shell leave at its start (job-shells.ts). */
  readonly priors: ValuePriors;
  readonly programs: ProgramFolders | undefined;
  readonly sourced: SourceSite | undefined;
}

const NO_PRIORS: ValuePriors = new Map();

/** What the shells of the command values of a file share, read from its text. */
export function valueShells(
  values: readonly DocumentValue[],
  { jobShells, envFiles, programs, stepFiles, sourced }: ShellSources,
  { text, references }: { text: string; references?: VariableReferences | undefined },
): ValueShells {
  const shellTextOf = (value: DocumentString) => {
    const { script } = yamlScript(text, value, references);
    return { text: script.text, holes: script.holes.map((hole) => hole.span) };
  };
  const readFile = (written: string) => envFiles?.get(written);
  const priors = jobShells?.priorsOf(values, shellTextOf, readFile, stepFiles);
  return { priors: priors ?? NO_PRIORS, programs, sourced };
}
