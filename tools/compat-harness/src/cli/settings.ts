import { parseArgs } from "node:util";
import { z } from "zod";
import { parseCorpusShard } from "../domain/corpus-shard.ts";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";

/** Commands of the harness CLI, in the order a full run uses them. */
export const HarnessCommand = {
  Manifest: "manifest",
  Fetch: "fetch",
  Generate: "generate",
  /** Time each too-slow case again, alone (ADR-038, 2026-11-23), before `compare`. */
  Remeasure: "remeasure",
  Compare: "compare",
  CheckOptIn: "check-opt-in",
  Report: "report",
  Dependents: "dependents",
  /** Combine the results of a sharded run (ADR-038). */
  Merge: "merge",
  /** The release gate over stored results, after `merge`. */
  Gate: "gate",
  /** Write `corpus/shard-weights.json` from the results of a whole-corpus run (ADR-038). */
  ShardWeights: "shard-weights",
} as const;

export type HarnessCommand = (typeof HarnessCommand)[keyof typeof HarnessCommand];

/** How the dependents command switches a candidate project to openapi-typesafe. */
export const SwitchMode = {
  /** Rename the packages, specifiers and the command in place (ENGINEERING_PLAN 8.4). */
  Names: "names",
  /** Run the migration tool, as a user does (ENGINEERING_PLAN 10.1). */
  Migrate: "migrate",
} as const;

export type SwitchMode = (typeof SwitchMode)[keyof typeof SwitchMode];

/** Defaults of the business parameters; each can be overridden by a CLI option. */
export const HARNESS_DEFAULTS = {
  apisGuruListUrl: "https://api.apis.guru/v2/list.json",
  cacheDir: ".cache/compat",
  logDir: "../../.logs/harness",
  /** Per-PR subset size (ENGINEERING_PLAN 2.6). */
  subsetSize: 200,
  /**
   * Downloads are network-bound; generator runs are CPU-bound, so they default to fewer workers.
   */
  fetchConcurrency: 8,
  workConcurrency: 4,
  /**
   * Time limit of a generator run (ADR-038, 2026-11-23). A run with a reference (`--reference`,
   * the golden label generated earlier on the same runner) gets three times the golden run of the
   * same case, at least two minutes. A run without one (the golden runs) gets three times the
   * slowest golden run measured on GitHub runners, Microsoft Graph beta at 72 s on 2026-11-19
   * (3 x 72 = 216 s), rounded up to whole minutes.
   */
  generatorTimeLimits: { fallbackMs: 240_000, minimumMs: 120_000, referenceFactor: 3 },
  /**
   * Generator time `remeasure` may spend in a shard (ADR-038, 2026-11-23), sized for a night of
   * noise only. With the balanced shards a shard holds at most 28 gate cases whose golden run takes
   * at least 10 s (the 28 option sets of Microsoft Graph beta). In the CI nightly run of 2026-11-23
   * their runs took 29.1 minutes (fork base) plus 43.4 (current) = 72.4 minutes; if every one of
   * them is noisy above 2x and clears on its second run, re-running them takes about that long, so
   * the budget is 80 minutes. A real slowdown stops its document at the first confirmed case. A
   * case started just before the budget runs to its end: at most its two time limits, 240 s
   * (golden) plus max(120 s, 3 x the fork-base run of the case) for the candidate. That is
   * 3 x 72 s = 216 s only while golden runs stay at or below 72 s; then a shard spends at most
   * 80 + 7.6 minutes here.
   */
  remeasureBudgetMs: 4_800_000,
  /** A run that hits the limit is started once more before it counts as timed out. */
  generatorTimeoutRetries: 1,
  /**
   * Per step of a dependent project. A cold install of a monorepo takes a few minutes and a full
   * test suite about as long; ten minutes stops a hung watcher without cutting a slow but real run.
   */
  dependentStepTimeoutMs: 600_000,
  /** The openapi-typesafe packages the dependents command packs, relative to this package. */
  packagesDir: "../../packages",
  /** The migration tool's command, relative to this package; it must be built. */
  migrateBin: "../../packages/openapi-typesafe-migrate/bin/migrate.js",
  /** A migration reads and writes each project file once; a minute covers a large monorepo. */
  migrateTimeoutMs: 60_000,
  /** Under the system temporary directory: outside the repository, see DEPENDENTS_WORK_PATHS. */
  dependentsWorkDirName: "openapi-typesafe-dependents",
  /** Large documents download in seconds; a minute covers slow mirrors without hanging the run. */
  httpTimeoutMs: 60_000,
  retryAttempts: 4,
  retryInitialDelayMs: 1_000,
  userAgent: "openapi-typesafe-compat-harness",
} as const;

const PositiveInteger = z.coerce.number().int().positive();

const ShardSchema = z.string().transform((text, context) => {
  const shard = parseCorpusShard(text);
  if (shard === undefined) {
    context.addIssue({ code: "custom", message: "expected <index>/<count>, 1 <= index <= count" });
    return z.NEVER;
  }
  return shard;
});

/** A run label: it names cache folders and result files. */
const LabelSchema = z.string().regex(/^[a-z0-9.-]+$/);

const SettingsSchema = z.object({
  command: z.enum(Object.values(HarnessCommand)),
  cacheDir: z.string().min(1).default(HARNESS_DEFAULTS.cacheDir),
  logDir: z.string().min(1).default(HARNESS_DEFAULTS.logDir),
  apisGuruListUrl: z.url().default(HARNESS_DEFAULTS.apisGuruListUrl),
  /** "all" or a number of entries for `selectCorpusSubset`. */
  corpus: z.union([z.literal("all"), PositiveInteger]).default(HARNESS_DEFAULTS.subsetSize),
  optionSets: z
    .string()
    .min(1)
    .default("default")
    .transform((ids) => ids.split(",").map((id) => id.trim())),
  /** `generate` only: one shard of the selected corpus; absent: all of it. */
  shard: ShardSchema.optional(),
  /** `merge` only: the directory with one results directory per shard. */
  shards: z.string().min(1).optional(),
  label: LabelSchema.optional(),
  /** `shard-weights` only: the labels whose generation results are summed. */
  labels: z
    .string()
    .transform((labels) => labels.split(",").map((label) => label.trim()))
    .pipe(z.array(LabelSchema))
    .optional(),
  cli: z.string().min(1).optional(),
  /** `remeasure` only: the generator of the golden label (`--cli` is the candidate's). */
  goldenCli: z.string().min(1).optional(),
  golden: z.string().min(1).optional(),
  candidate: z.string().min(1).optional(),
  /** `generate` only: the label whose run of each case sets that case's time limit. */
  reference: z.string().min(1).optional(),
  isTypeCheckEnabled: z.boolean().default(false),
  /**
   * `compare` and `report` only: leave the intentional differences out. They describe fixes of
   * openapi-typesafe, so they belong only in comparisons whose candidate is openapi-typesafe.
   */
  isExactComparison: z.boolean().default(false),
  isHashUpdateAllowed: z.boolean().default(false),
  concurrency: PositiveInteger.optional(),
  /**
   * Absent: the command default. For `generate` it replaces the computed time limit of every run;
   * for `dependents` it is the limit of each step.
   */
  timeoutMs: PositiveInteger.optional(),
  /** Ids of the dependent projects to check; absent: every project of the manifest. */
  projects: z
    .string()
    .min(1)
    .transform((ids) => ids.split(",").map((id) => id.trim()))
    .optional(),
  /** Absent: `<system temporary directory>/openapi-typesafe-dependents`. */
  workDir: z.string().min(1).optional(),
  switchMode: z.enum(Object.values(SwitchMode)).default(SwitchMode.Names),
});

export type HarnessSettings = z.infer<typeof SettingsSchema>;

const CLI_OPTIONS = {
  "cache-dir": { type: "string" },
  "log-dir": { type: "string" },
  "apis-guru-list-url": { type: "string" },
  corpus: { type: "string" },
  "option-sets": { type: "string" },
  shard: { type: "string" },
  shards: { type: "string" },
  label: { type: "string" },
  labels: { type: "string" },
  cli: { type: "string" },
  "golden-cli": { type: "string" },
  golden: { type: "string" },
  candidate: { type: "string" },
  reference: { type: "string" },
  types: { type: "boolean" },
  exact: { type: "boolean" },
  "update-hashes": { type: "boolean" },
  concurrency: { type: "string" },
  "timeout-ms": { type: "string" },
  projects: { type: "string" },
  "work-dir": { type: "string" },
  switch: { type: "string" },
} as const;

/**
 * Parse and validate `harness <command> [options]`. Throws SETTINGS_INVALID with a readable
 * message.
 */
export function parseSettings(argv: readonly string[]): HarnessSettings {
  const { positionals, values } = parseArgs({
    args: [...argv],
    options: CLI_OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  const parsed = SettingsSchema.safeParse({
    command: positionals[0],
    cacheDir: values["cache-dir"],
    logDir: values["log-dir"],
    apisGuruListUrl: values["apis-guru-list-url"],
    corpus: values.corpus,
    optionSets: values["option-sets"],
    shard: values.shard,
    shards: values.shards,
    label: values.label,
    labels: values.labels,
    cli: values.cli,
    goldenCli: values["golden-cli"],
    golden: values.golden,
    candidate: values.candidate,
    reference: values.reference,
    isTypeCheckEnabled: values.types,
    isExactComparison: values.exact,
    isHashUpdateAllowed: values["update-hashes"],
    concurrency: values.concurrency,
    timeoutMs: values["timeout-ms"],
    projects: values.projects,
    workDir: values["work-dir"],
    switchMode: values.switch,
  });
  if (!parsed.success) {
    throw new HarnessError(HarnessErrorCode.SettingsInvalid, z.prettifyError(parsed.error));
  }
  return parsed.data;
}

/** Return a required option or fail with a message that names the option. */
export function requireOption(
  value: string | undefined,
  option: string,
  command: HarnessCommand,
): string {
  if (value === undefined) {
    throw new HarnessError(
      HarnessErrorCode.SettingsInvalid,
      `The ${command} command needs --${option}`,
    );
  }
  return value;
}
