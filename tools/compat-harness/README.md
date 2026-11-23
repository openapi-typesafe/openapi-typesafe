# Compatibility harness

Defines what "compatible" means for openapi-typesafe (ENGINEERING_PLAN, Phase 2). It downloads a
real-world corpus of OpenAPI 3.x documents, runs generators over it, and compares their outputs.

Only the manifest (`corpus/manifest.json`, URLs and SHA-256 hashes) and the curated list
(`corpus/curated.json`, sources pinned to a commit) live in git. The documents carry their owners'
licenses and are never redistributed: they are downloaded into `.cache/compat` and verified against
the hashes.

## Commands

Run from this directory with Node 22.18 or newer (TypeScript runs natively, no build step).

```sh
pnpm harness manifest                     # rebuild corpus/manifest.json from APIs.guru + curated list
pnpm harness fetch --corpus 200           # download the CI subset (or --corpus all)
pnpm harness generate --label fork-base --cli <path/to/bin/cli.js> --option-sets all
pnpm harness generate --label current --cli ../../packages/openapi-typesafe/bin/cli.js --option-sets all
# time the too-slow cases again, alone
pnpm harness remeasure --golden fork-base --golden-cli <path/to/bin/cli.js> \
  --candidate current --cli ../../packages/openapi-typesafe/bin/cli.js
pnpm harness compare --golden fork-base --candidate current --types
pnpm harness generate --label current-opt-in --cli ../../packages/openapi-typesafe/bin/cli.js --option-sets opt-in
pnpm harness check-opt-in --label current-opt-in   # opt-in flags against their own baselines
pnpm harness dependents                   # real projects (ENGINEERING_PLAN 8.4), before `report`
pnpm harness report --golden fork-base --candidate current
pnpm harness generate --label current --cli <cli> --corpus all --shard 3/16   # one shard (ADR-038)
pnpm harness merge --shards <dir>         # combine the results directories of every shard
pnpm harness shard-weights --labels fork-base,upstream-7.13.0,current,current-opt-in   # after merge
pnpm harness gate --golden fork-base --candidate current --label current-opt-in   # stored gate
```

| Option                                    | Meaning                                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--corpus <n\|all>`                       | Deterministic subset of `n` entries (all curated + evenly spread APIs.guru), or the full corpus                                                  |
| `--option-sets <ids\|all\|opt-in>`        | Comma-separated option set ids (`default`, `enum`, `root-types+root-types-keep-casing`, …); `opt-in` selects the opt-in sets and their baselines |
| `--shard <index>/<count>`                 | `generate` only: one of `count` shards of the selected corpus, dealt out by `corpus/shard-weights.json`; writes `results/shard.json`             |
| `--labels <a,b,...>`                      | `shard-weights` only: the labels whose whole-corpus generation results give each entry its weight                                                |
| `--shards <dir>`                          | `merge` only: a directory with one copy of a shard's `results` directory per shard                                                               |
| `--types`                                 | Also run the strict type-identity check on outputs whose text differs                                                                            |
| `--exact`                                 | `compare` and `report` only: leave the intentional differences out (for two openapi-typescript builds, such as `upstream-7.13.0` vs `fork-base`) |
| `--reference <label>`                     | `generate` only: the label whose run of each case sets that case's time limit (see **Time limit**)                                               |
| `--golden-cli <path>`                     | `remeasure` only: the golden label's generator (`--cli` is the candidate's; see **Speed**)                                                       |
| `--update-hashes`                         | Accept changed documents and record their new hashes (refreshing the corpus on purpose)                                                          |
| `--concurrency <n>` / `--timeout-ms <n>`  | Worker count; one fixed generator time limit for every run instead of the computed one (per step for `dependents`, default 10 minutes)           |
| `--projects <ids>` / `--work-dir <path>`  | `dependents` only: comma-separated project ids; work directory (default: system temp)                                                            |
| `--switch names\|migrate`                 | `dependents` only: rename by package name (default), or run `openapi-typesafe-migrate --write` (build it first)                                  |
| `--cache-dir <path>` / `--log-dir <path>` | Defaults: `.cache/compat`, `../../.logs/harness`                                                                                                 |

Exit codes: `0` passed, `1` the command found problems (failed downloads, mismatches, timeouts),
`2` invalid arguments or a command that stopped with an error. The scripts accept only `1` as
findings (`accept_findings` in `scripts/compat-exit.sh`); any other code ends the run, so a broken
harness never reads as "differences found".

## Scripts

- `scripts/prepare-generators.sh` builds the two golden generators of task 2.2 in
  `.cache/compat/generators`: `fork-base` (a git worktree of the `fork-base` tag, built with its own
  lockfile) and `upstream-7.13.0` (the published `openapi-typescript@7.13.0` from npm), both with
  TypeScript 5.9.3. Remove the worktree with `git worktree remove .cache/compat/generators/fork-base`.
- `scripts/run-compat.sh [corpus] [option-sets]` generates with both goldens and the current build,
  then compares and reports `fork-base` vs `current` (the release gate, exit code 1 on a mismatch)
  and `upstream-7.13.0` vs `fork-base` (documentation of unreleased upstream changes, with
  `--exact`: the intentional differences are fixes of openapi-typesafe, which neither has; a
  vitest checks both scripts keep `--exact` on exactly this pair). The
  harness runs with an 8 GB heap: the largest type check (Microsoft Graph beta with `--enum`) needs
  more than 3 GB.
- `scripts/run-compat.sh <corpus> <option-sets> <index>/<count>` runs one shard of the same: it
  generates, compares and checks the opt-in flags for that shard only, without the reports. The
  entries are dealt out by `corpus/shard-weights.json`, so each shard has about the same cost;
  `shard-weights` rewrites it from the merged results of a full run: per entry, the generator time
  of the given labels plus the type-check time of the comparisons between them (`typeCheckMs`).
  The committed table predates `typeCheckMs` and has no upstream run; its `description` says what
  it counts (ADR-038).
  `scripts/merge-compat.sh <shards-dir> [option-sets]` merges the results of every shard
  (`merge`), checks the release gate on the whole corpus (`gate`, exit code 1 on a mismatch, an
  opt-in regression, a run that timed out or a candidate run too slow) and renders both reports.
- CI (`.github/workflows/compat.yml`) runs the 200-entry subset with default options on every pull
  request. The full matrix runs on demand, and nightly once the repository is public, as 16 shard
  jobs, a real-project job and a report job (ADR-038); the report job uploads the `compat-all`
  artifact.

## Logs and outputs

- Every run writes a JSON-lines log to `.logs/harness/<UTC time>-<command>.jsonl` at the repository
  root; the terminal shows the log path and a one-line result.
- `.cache/compat/outputs/<label>/<option set>/<entry>.ts`: generated files.
- `.cache/compat/results/`: per-label generation results and comparison results (JSON).
  A `generate` run replaces its label's results, so a run with another `--corpus` or `--option-sets`
  needs its own label (for example `fork-base-full`), or later comparisons see only that run's cases.
- `.cache/compat/reports/<golden>__vs__<candidate>.{md,json}`: the compatibility report.

## Comparison rules

- **Text:** after normalizing line endings, trailing whitespace, and the product name in the file
  header and the discriminator JSDoc (the fork's rename is an intended difference).
- **Types:** every exported type must be identical under
  `(<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)`. This catches `readonly`
  and `any` differences that mutual assignability misses. Enums, generic types and exported
  values (`export const`, such as the `--enum-values` arrays) are compared by declaration text.
  TypeScript enums are nominal, so a type that uses an enum would never be identical across two
  files; the check points each candidate enum whose text equals the golden one at the golden enum,
  if every member value is a literal (an initializer such as `B = A.x` depends on other
  declarations, so the same text does not mean the same value), and a type that uses an enum of
  other text stays different. Only the "not identical" error (TS2344) of the check counts as a
  difference: TypeScript giving up (TS2589, TS2321, TS2859, or a `RangeError`) is `CHECKER_LIMIT`,
  and any other error in the check stops the command with `IDENTITY_CHECK_INVALID`. A case where
  every golden type is identical and the candidate only exports more names is `types-added`: it
  counts for the **kept types** rate (what an existing user of the golden output can rely on), not
  for type identity.
- **Intentional differences:** bug fixes that change output on purpose (ENGINEERING_PLAN 7.4) are
  listed in `src/domain/intentional-differences.ts`, each with its upstream issues and a rewrite of
  the golden text. The comparison applies the rewrites to the golden text first, so a case that
  differs only by them counts as identical; the report lists every rewrite with the cases it changed.
- **Golden output that does not compile:** with `--types`, a case whose golden types differ, or
  whose candidate exports more names, is `golden-invalid` when the golden file does not compile on
  its own (strict, no ambient types) and the candidate has no more errors: a fix of invalid output,
  which the backlog policy ships by default (a golden `export const 200_OKValues` does not parse as
  a name, so the valid `value200_OKValues` of ours is only an added name). With more errors it
  stays `different` (or `types-added`). A golden file that declares two enums of one name
  counts as invalid too when the candidate declares none twice: TypeScript merges them without an
  error, so each schema accepts the other's values (RC4 G8, ADR-021). So does a golden file that
  gives a schema the enum of other values that another schema has (RC5 G1), when the candidate only
  declares an enum of the schema's own values for it, and one that types a property of an
  intersected object literal (`Base & { mode: OwnMode }`) by an enum of its own while the base types
  it by another enum, when the candidate only points the property at the base's enum, narrowed to
  values of its own enum, and drops or reorders enum declarations: two TypeScript enums intersect
  to `never` (ADR-021, 2026-11-16).
- Cases where the golden generator fails, times out, or its output does not compile are excluded
  from the identity rates.
- **Time limit** (ADR-038, 2026-11-23): with `--reference <label>`, each run gets three times the
  reference label's run of the same case (for an opt-in set: of its baseline set), at least 2
  minutes. The scripts pass `--reference fork-base` for `current` and `current-opt-in`; the
  fork-base run is earlier in the same job, on the same machine; other runs beside it still move
  the ratio, which the factor 3 leaves room for. A run without a
  reference (the golden runs) gets 4 minutes, three times the slowest golden run measured (72 s).
  `--timeout-ms` sets one fixed limit instead. A run that hits its limit is started once more, and
  the results record the limit and the number of attempts. A run that times out on every attempt is
  `candidate-timed-out` or `golden-timed-out` in `compare`, `candidate-timed-out` or
  `baseline-timed-out` in `check-opt-in`: a resource problem, not a mismatch or regression, counted
  on its own line (`... 0 mismatches, 1 timed out`); it still fails the gate. A successful run above
  two thirds of its limit (twice the reference) is logged as `generation_near_timeout` and counted
  as `near-time-limit` in the `generate` line.
- **Speed:** where the golden run takes at least 10 s, a candidate run more than 2x the golden run
  fails the gate on its own line (`... 1 too slow`); more than 1.25x is a warning: logged as
  `generation_slower_than_golden` and listed in the report's "Slower than the golden" table. The
  first runs share the runner with three other generator runs, so their ratio is noisy:
  `remeasure --golden <label> --golden-cli <cli> --candidate <label> --cli <cli>` runs the cases
  above 2x again, golden then candidate, with nothing else running, and writes
  `.cache/compat/results/<golden>__vs__<candidate>.speed.json`. Each second ratio decides only its
  own case. Within a document the cases run highest first ratio first, and the first case that
  stays above 2x (or cannot be re-run) ends that document: the gate fails anyway, so its other
  cases keep their first verdict. `compare` fails a case only when its second ratio is above 2x
  too, or when it has none: its re-run failed or timed out (after a failed golden re-run the
  candidate is not run), another case of its document was confirmed first, or the re-runs had
  spent 50 minutes of generator time (both logged as `speed_remeasurement_skipped` and stored in
  the `.speed.json` file with their reason). The gate line and the report count the budget skips on
  their own (`3 too slow (1 not re-measured: budget spent)`). `generate` removes the `.speed.json`
  files of its label, so an old re-measurement never decides a new run. The verdict is the
  comparison's `speed` field, not its status: a too-slow case stays `identical` or `different`.
- **Opt-in flags** (`--binary-as-blob`, ...): flags the golden generators do not have, off by
  default. They are not in the matrix. Each opt-in option set has a baseline, the matrix option
  set with the same flags without the opt-in one (`binary-as-blob+immutable` → `immutable`), and
  `check-opt-in` compares the two outputs of the same label: the same text is `unchanged`; other
  output must compile (`compiles`) or have no more errors than the baseline (`no-new-errors`).
  `more-errors` and `candidate-failed` fail the command. Results go to
  `.cache/compat/results/<label>.opt-in.json`.

## Real projects

`pnpm harness dependents` checks the open-source projects of `corpus/dependents.json`, each pinned to
a commit. Only the manifest lives in git; the projects are cloned into the work directory, which is
outside this repository so their package managers do not see the openapi-typesafe workspace.

1. The openapi-typesafe packages are packed with `pnpm pack`, and the dependencies between them are
   pointed at the other tarballs, because the packages are not on a registry.
2. Each project runs twice from a fresh git worktree: as it is (baseline), and switched to
   openapi-typesafe by package name only (candidate). The switch renames the packages in every
   `package.json`, the generator command in scripts, and quoted module specifiers in source files.
   The baseline pins the original packages to the upstream releases the fork starts from
   (`UPSTREAM_BASE_VERSIONS`), so the two runs differ by the switch alone: a project on an older
   upstream release can break on upstream changes (openapi-fetch 0.13 → 0.17, for example), and
   that is not a difference of openapi-typesafe.
3. Each run installs with lifecycle scripts disabled and then runs the project steps of the
   manifest in order. A project that fails on the upstream releases reports `baseline-failed`: its
   entry needs work. A step that passes on upstream and fails after the switch reports `regressed`.
4. Files the steps generate are compared between the runs like corpus outputs.

The commands run with a reduced environment (`PATH`, `HOME`, `TMPDIR`, `USER`, plus `CI=1`,
`LANG=en_US.UTF-8` and `TZ=UTC` like a CI runner), so tokens of the calling shell never reach
third-party scripts. Run the command with Node.js 24 (the active LTS, which the projects' own CI
uses) first on `PATH`: on Node.js 26 some project tests fail on their own, because of the
`module.register()` deprecation warning and the Web Storage globals. Bun projects need `bun` on
`PATH`.
Each step writes its full output to `.logs/harness/<run>-dependents/<project>/<variant>/<step>.log`;
results go to `.cache/compat/results/dependents.json` and into the "Real projects" section of the
next report. Checkouts of passed projects are deleted; failed ones stay for inspection.

To add a project, pin its current commit, list the steps its CI runs that work offline (generate,
type-check, build, unit tests), and note in `notes` why steps were left out.

## Layout

`src/domain` (pure rules) → `src/application` (ports and use cases) → `src/adapters` (Node, fetch,
TypeScript) → `src/cli` (composition root). Unit tests use the in-memory fakes in `test/fakes`;
adapter tests use a temporary directory, a local HTTP server, and a fake generator script.
