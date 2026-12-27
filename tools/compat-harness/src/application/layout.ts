import type { CorpusEntry, CorpusEntryId } from "../domain/corpus-entry.ts";

/**
 * File layout of the harness. Repository paths are relative to the harness package; cache paths are
 * relative to the cache directory (downloaded documents and generated outputs are never committed).
 */
export const REPOSITORY_PATHS = {
  manifest: "corpus/manifest.json",
  curatedCatalog: "corpus/curated.json",
  dependents: "corpus/dependents.json",
  /** Measured cost of each corpus entry, by which `generate --shard` deals the entries out. */
  shardWeights: "corpus/shard-weights.json",
} as const;

const KNOWN_DOCUMENT_EXTENSIONS = [".json", ".yaml", ".yml"] as const;
const DEFAULT_DOCUMENT_EXTENSION = ".json";

/** Keep the source extension, because the schema loader picks the parser from it. */
export function documentPath(entry: CorpusEntry): string {
  const pathname = new URL(entry.sourceUrl).pathname.toLowerCase();
  const extension =
    KNOWN_DOCUMENT_EXTENSIONS.find((known) => pathname.endsWith(known)) ??
    DEFAULT_DOCUMENT_EXTENSION;
  return `documents/${entry.id}${extension}`;
}

/** Generated TypeScript of one generator label, option set and entry. */
export function outputPath(label: string, optionSetId: string, entryId: CorpusEntryId): string {
  return `outputs/${label}/${optionSetId}/${entryId}.ts`;
}

/** Directory of the result files; a shard job uploads it as it is (ADR-038). */
export const RESULTS_DIRECTORY = "results";

/** Which shard of the corpus the results directory holds; absent after an unsharded run. */
export const SHARD_DESCRIPTOR_FILE = "shard.json";

export const SHARD_DESCRIPTOR_PATH = `${RESULTS_DIRECTORY}/${SHARD_DESCRIPTOR_FILE}`;

/** File name suffixes of the per-case result files, which `merge` combines across shards. */
export const RESULT_FILE_SUFFIXES = {
  generation: ".generation.json",
  comparison: ".comparison.json",
  optIn: ".opt-in.json",
  speed: ".speed.json",
} as const;

/** Between the golden and the candidate label in the file names of a comparison. */
const PAIR_SEPARATOR = "__vs__";

/** Per-run generation results of one generator label. */
export function generationResultsPath(label: string): string {
  return `${RESULTS_DIRECTORY}/${label}${RESULT_FILE_SUFFIXES.generation}`;
}

/** Comparison results of a candidate label against a golden label. */
export function comparisonResultsPath(goldenLabel: string, candidateLabel: string): string {
  const pair = `${goldenLabel}${PAIR_SEPARATOR}${candidateLabel}`;
  return `${RESULTS_DIRECTORY}/${pair}${RESULT_FILE_SUFFIXES.comparison}`;
}

/** Re-measured speed of the too slow cases of a candidate label against a golden label. */
export function speedRemeasurementsPath(goldenLabel: string, candidateLabel: string): string {
  const pair = `${goldenLabel}${PAIR_SEPARATOR}${candidateLabel}`;
  return `${RESULTS_DIRECTORY}/${pair}${RESULT_FILE_SUFFIXES.speed}`;
}

/** The golden and the candidate label of a results file name of a pair kind; [] for another. */
function labelPairOf(name: string, suffix: string): readonly string[] {
  const pair = name.endsWith(suffix) ? name.slice(0, -suffix.length).split(PAIR_SEPARATOR) : [];
  return pair.length === 2 ? pair : [];
}

/** Whether a results file name is the re-measurements of a pair that includes `label`. */
export function isSpeedRemeasurementsOf(name: string, label: string): boolean {
  return labelPairOf(name, RESULT_FILE_SUFFIXES.speed).includes(label);
}

/** Whether a results file name is the comparison of two of `labels`. */
export function isComparisonWithin(name: string, labels: readonly string[]): boolean {
  const pair = labelPairOf(name, RESULT_FILE_SUFFIXES.comparison);
  return pair.length > 0 && pair.every((label) => labels.includes(label));
}

/** Scratch outputs of `remeasure`, removed when it ends, so the compared outputs stay. */
export const REMEASURE_DIRECTORY = "remeasure";

/** Scratch output of a re-measured run. */
export function remeasuredOutputPath(
  label: string,
  optionSetId: string,
  entryId: CorpusEntryId,
): string {
  return `${REMEASURE_DIRECTORY}/${label}/${optionSetId}/${entryId}.ts`;
}

/** Opt-in check results of one generator label. */
export function optInResultsPath(label: string): string {
  return `${RESULTS_DIRECTORY}/${label}${RESULT_FILE_SUFFIXES.optIn}`;
}

/** Rendered report files of one comparison. */
export function reportPaths(
  goldenLabel: string,
  candidateLabel: string,
): { markdown: string; json: string } {
  const base = `reports/${goldenLabel}${PAIR_SEPARATOR}${candidateLabel}`;
  return { markdown: `${base}.md`, json: `${base}.json` };
}

/** Results of the last `dependents` run. */
export const DEPENDENTS_RESULTS_PATH = `${RESULTS_DIRECTORY}/dependents.json`;

/**
 * Layout of the dependents work directory. It lives outside this repository, because a package
 * manager run inside the openapi-typesafe workspace would treat a checked-out project as part of
 * it.
 */
export const DEPENDENTS_WORK_PATHS = {
  /** Packed openapi-typesafe packages the candidate runs install. */
  packages: "packages",
} as const;

/** Git repository that holds the pinned commits of one project. */
export function dependentRepositoryPath(projectId: string): string {
  return `repositories/${projectId}`;
}

/** Checkout of one project for one run variant (`baseline` or `candidate`). */
export function dependentCheckoutPath(projectId: string, variant: string): string {
  return `checkouts/${projectId}/${variant}`;
}

/** Join forward-slash path segments, dropping empty and `.` segments. */
export function joinPath(...segments: readonly string[]): string {
  return segments
    .flatMap((segment) => segment.split("/"))
    .filter((part, index) => part !== "." && (part !== "" || index === 0))
    .join("/");
}
