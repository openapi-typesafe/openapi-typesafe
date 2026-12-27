# ADR-038: The full compatibility run is split into 16 shard jobs

- Status: Accepted
- Date: 2026-11-07

## Context

The full compatibility run (`compat` workflow, on demand and nightly once the repository is
public) generates the whole corpus (1,820 documents) with the whole option matrix (28 option
sets) three times, plus the opt-in option sets once, then compares and checks the outputs. It was
one job with a limit of 240 minutes (ADR-029).

Run 42381789068 on 2026-11-07, on the runner of the private repository, hit that limit: setup took
2 minutes, the real-project check 14 minutes, and the first `generate` (fork-base) finished 46,548
of its 50,960 cases in the remaining 225 minutes. Once the repository is public, every nightly run
would fail the same way.

Estimate of the whole run on that runner. The fork-base label takes about 246 minutes (the
225-minute share scaled to every case). The other steps are scaled from local runs (M-series Mac,
4 workers) by the sum of the per-case durations of each label, or by the wall time of a label
when the step has no per-case durations:

| Step | Local | CI estimate |
|---|---|---|
| generate fork-base | 455 min of case time | 246 min (measured share) |
| generate upstream-7.13.0 | about the same generator as fork-base | 246 min |
| generate current | 300 min of case time, 48–58 min wall | 162 min |
| generate current-opt-in | 92 min of case time, 39 min wall | 50 min |
| compare `--types`, twice | 13–15 min wall each | 90 min |
| check-opt-in | 5 min wall | 16 min |
| total | | about 810 min |

## Decision

1. **16 shard jobs.** Each job generates and compares every 16th entry of the selected corpus
   (`generate --shard <index>/<count>`): shard `i` takes entries `i - 1`, `i - 1 + 16`, and so on.
   Every n-th entry instead of a block spreads the many versions of one large API over the
   shards. With the per-entry times of the local run, the slowest shard takes 1.33 times the
   average: about 810 / 16 × 1.33 ≈ 68 minutes, plus 3 minutes of setup. (Replaced by shards of
   measured cost: amendment "Shards by measured cost" of 2026-11-23.)
2. **Shard results are merged by the harness.** `generate` writes `results/shard.json` with its
   shard. Each shard job uploads its `results` directory (JSON only, no generated files). The report
   job downloads them and runs `harness merge --shards <dir>`, which checks that the directories are
   shards 1 to N of one split, each with the same result files and case counts that fit the split,
   and writes the merged files in the order of an unsharded run. (Since the amendment "Shards by
   measured cost" of 2026-11-23, `shard.json` lists the positions of its entries and `merge`
   checks them instead of the counts.) `harness gate` then applies the
   release gate of `compare` and `check-opt-in` to the stored results, and `harness report` renders
   the reports unchanged. `scripts/merge-compat.sh` runs these three steps;
   `scripts/run-compat.sh <corpus> <option-sets> <shard>` runs one shard without the reports.
3. **The real-project check is its own job,** in parallel with the shards. The report job downloads
   its `dependents.json`, so the report keeps its "Real projects" section.
4. **The report job runs after every shard and the project check, also when one of them failed,**
   and uploads the `compat-all` artifact with the same paths as before (RELEASING.md, step 6). A
   shard with a mismatch is red too, so the failing slice is visible. Shard and project logs are in
   their own artifacts (`compat-shard-<i>-logs`, `compat-dependents-logs`).
5. **Time limits by the rule of ADR-029** (about three times the slowest normal run; above 30
   minutes, rounded up to a multiple of 30):

   | Job | Slowest normal run | Limit |
   |---|---|---|
   | compatibility (full, shard i) | about 70 min (estimate above) | 210 |
   | compatibility (full, real projects) | 15 min (measured, setup included) | 60 |
   | compatibility (full, report) | a few minutes (16 downloads, about 60 MB of JSON) | 15 |

   The per-PR subset job does not change: about 6 minutes, limit 20.

`run-compat.sh` without a shard works as before, for the local run before a release.

## Alternatives

- **Raise the limit of the one job.** The run takes about 810 minutes on this runner, and GitHub
  stops any job after 360 minutes.
- **Fewer shards.** With 12, the slowest shard takes about 84 minutes and its limit would exceed
  the old 240. With 8, about 140 minutes, too close to 360 with the 3x rule.
- **More shards.** GitHub Free runs at most 20 jobs of an account at once. 16 shards and the project
  check use 17, so other workflows still start. With 24 or 32 shards the jobs queue, and each job
  adds about 3 minutes of setup (checkout, install, build, golden generators).
- **Shards by hash of the entry id.** Stable when the corpus changes, but the shard sizes then vary
  by chance; every n-th entry gave sizes that differ by at most one. (Both deal out entries
  without their cost; the amendment "Shards by measured cost" of 2026-11-23 replaces them.)
- **Merge with shell glue (`jq`).** The harness already decodes and validates every result file; a
  merge in the harness has unit tests and the same error codes as the other commands.
- **Shard by option set.** 28 option sets do not divide evenly, and one large document then runs in
  every shard of its label.

## Consequences

- A full run uses about the same runner minutes as before, plus about 50 minutes of setup in the
  shards, and its wall time is about 75 minutes instead of more than 13 hours.
- 16 jobs fetch the corpus. The cache key is the same for all of them, so the first one that saves
  it saves the whole corpus.
- The report job's logs in `compat-all` are only those of the merge, gate and report commands.
- The shard count is the length of the matrix list in `compat.yml`; the jobs read it from
  `strategy.job-total`, so it is written once.

## Review trigger

The first full runs on the runner of the public repository (4 CPUs instead of 2): measure the
slowest shard and lower the limit by the rule of ADR-029. Also when a shard fails on its limit
without a hang, or the corpus or option matrix grows by more than a quarter.

## Amendment (2026-11-08): limits from the first measured run

The first full run on the public repository's runner (run 42485839061) passed: 50,960 cases, 0
mismatches, 22 of 22 projects. Its times differ from the estimate: the shards took 40 to 88 minutes
(median about 57), not about 70 at most, and the run took 1 hour 43 minutes of wall time. The spread
comes from the corpus, where a few very large documents land in some shards.

By the rule of ADR-029, the shard limit is 270 minutes (3 x 88 = 264, rounded up to a multiple of
30), not 210, which was only 2.4 times the slowest shard. It stays below GitHub's 360. The real
projects job took 14 minutes, so its limit of 60 stays.

Review trigger: a shard slower than 120 minutes, which would bring 3x above 360; then split into
more shards or balance them by document size.

## Amendment (2026-11-23): time limit of one generator run, speed gate, timeouts as their own result

The nightly full run failed on 2026-11-19 and 2026-11-23 on the same commit that passed on the
other nights. Both times one openapi-typesafe run on Microsoft Graph beta (74 MB, the largest
document) hit the per-run limit of 120 s: `enum-values` in the gate comparison, and
`fix=path-param-type-names+path-params-as-types` in the opt-in check. That fixed limit was sized
for Cloudflare (27 MB).

Measured on the 16 shard jobs of 2026-11-23 (both labels of a case run in the same job, so on the
same runner):

- Graph beta: openapi-typesafe took 49 to 120 s on that commit's runners (median 92 s on
  2026-11-23), the fork base 35 to 70 s (median 63 s). The ratio per case was 1.25 to 1.81. A
  review of the same day found that this ratio had grown from about 0.7 to about 1.5 without any
  check noticing: a fixed limit with headroom absorbs a slowdown until it fails as a flake.
- Every case whose fork-base run took at least 10 s (83 cases): ratio 1.13 to 1.81, median 1.35;
  74 above 1.25, none above 2.
- The slowest fork-base run of the corpus took 72 s.

Decisions:

1. **Per-run limit relative to the golden run.** A run of `current` or `current-opt-in` gets
   `max(120 s, 3 x the fork-base run of the same case)` (`--reference fork-base`; an opt-in set
   uses the run of its baseline set). The fork-base run is earlier in the same job, so on the
   same machine, and the factor 3 is the rule of ADR-029 applied per case. The two runs do not
   share the same load, though: each runs next to three other generator runs, which differ, so
   their ratio moves from night to night (1.25 to 1.81 for Graph beta above). The factor 3 leaves
   room for that; the speed gate (4) re-measures instead. A golden run has no reference and gets
   240 s: 3 x the slowest golden run (72 s = 216 s), rounded up to whole minutes.
   An earlier draft of this amendment set a fixed 360 s (3 x 120 s); 120 s was the old limit, not
   a measured run, so that number is withdrawn.
2. **One retry** of a run that hits the limit: a burst of load can push one normal run over it; a
   hang hits it again. The results record each run's limit and its number of attempts, and the
   report's reason is built from them. A hang of the largest case costs at most 2 x 240 s
   (golden) or 2 x 216 s (candidate, 3 x 72 s) of the 270-minute shard limit.
3. **Own statuses for timeouts.** A run that times out on every attempt is `candidate-timed-out`
   or `golden-timed-out` (comparison), `candidate-timed-out` or `baseline-timed-out` (opt-in
   check): never `candidate-failed`, a regression, or a dropped `golden-failed` / `baseline-failed`
   case. All fail the gate, counted on their own line, so a red run says whether the output is
   wrong or a run is too slow.
4. **Speed gate.** Where the golden run takes at least 10 s (below that, start-up time and noise
   decide the ratio), a case whose candidate run takes more than 2 x the golden run fails the gate
   on its own line (`... 1 too slow`). More than 1.25 x is a warning: logged
   (`generation_slower_than_golden`) and listed in the report. On 2026-11-23 no case was above 2,
   so the gate passes today and fails on a further slowdown; the warnings list is the measurement
   the drift above lacked. The opt-in check has no golden run, so only the relative limit applies
   there.

   The first runs are not a clean measurement: `generate` runs four generators at once, and the
   fork-base and `current` runs of a case run at different times next to different neighbours. A
   case beside Graph beta can take twice as long for that reason alone; even two runs of the same
   generator differed by 0.93 to 1.10. So a case above 2 x is not failed on that number:
   `remeasure` (in `run-compat.sh` after the last `generate`, before `compare`) runs that case
   again, the fork base and then `current`, one after the other with no other generator running.
   Without neighbours the load is the same for both, and the ratio measures the generators. The
   case fails only if the second ratio is above 2 x as well; a second run that fails or times out
   leaves the first measurement standing. Both measurements are recorded: the second in
   `<golden>__vs__<candidate>.speed.json` (merged like the other result files), both in the
   comparison's `speed` field and the report's "Slower than the golden" table. Only the cases
   above 2 x are re-run, so a night without them costs nothing.

   Speed is a field of the comparison, not a status: a too-slow case keeps `identical` or
   `different`, so the identity rates count its output as it is. An earlier version of this
   amendment replaced the status of a matching case with `candidate-too-slow`, which took the case
   out of the rates; that status is withdrawn.
5. **Early warning.** A successful run above two thirds of its own limit is logged
   (`generation_near_timeout`) and counted in the `generate` line. With a relative limit that is
   twice the reference, where the speed gate starts; a third would flag most runs.
6. **Explicit heap.** `run-compat.sh` runs the harness with an 8 GB heap. With the enum check below
   fixed, Graph beta `--enum` is fully type-checked: it runs out of memory with a 3 GB heap and
   passes with 4 GB, about the default on the 16 GB runner.
7. **Errors are not findings.** A harness command that stops with an error exits with 2, not 1.
   The scripts accept only 1 as findings; any other code (2, or a crash of node) ends the run.

The same runs showed 3 `upstream-7.13.0` vs `fork-base` mismatches every night (documentation
only, not the gate): the identity check called every type that uses an enum different, because the
enums of two files are never identical to TypeScript, and the comparison applied the intentional
differences of openapi-typesafe to two openapi-typescript builds. The check now points a candidate
enum of the same text at the golden enum when every member value is a literal (`B = A.x` depends
on another declaration, so the same text is not the same value), and that comparison runs with
`--exact`; a vitest checks that both scripts keep `--exact` on exactly that pair. Exported
constants (the `--enum-values` arrays) are now compared by text too: before, the check saw only
types, so a changed array passed.

Both checks read the golden text after the intentional differences, served from memory like the
candidate, not the stored file: an intentional fix must not reappear as a difference of the
constants. An enum declared without `export` and exported by a list (`enum S {}; export { S }`) is
pointed at the golden enum like `export enum S`; one exported under another name is left apart.
Names the candidate adds count as `types-added` even when the golden file does not compile; the
one known added name, the `--enum-values` array `200_OKValues` that ours writes as
`value200_OKValues` (not valid JavaScript before), is a catalog entry of its own
(`enum-values-name-leading-digit`) that matches only that declaration.

Review trigger: a `near-time-limit` count above 0, a case in the slower-than-golden list above
1.5, or a new largest corpus document.

## Amendment (2026-11-23): shards by measured cost, a bounded re-measurement

The review trigger of 2026-11-08 has fired. On 2026-11-23 (logs of the nightly run) shard 8 took
157 minutes, the other shards far less:

| Step of shard 8 | Wall time |
|---|---|
| generate fork-base | 23.7 min |
| generate upstream-7.13.0 | 23.7 min |
| generate current | 25.0 min |
| compare fork-base vs current `--types` | 6.6 min |
| compare upstream-7.13.0 vs fork-base `--types --exact` | 22.5 min |
| generate current-opt-in | 51.2 min |
| check-opt-in | 3.9 min |
| total | 157 min |

Shard 8 holds Microsoft Graph beta and v1.0: every 16th entry happens to put all their versions
there. Its case time (the sum of the per-case durations; 4 runs at once) was 93.4 min for
fork-base (Graph 29.1), 93.5 for upstream (29.0), 98.2 for current (43.4) and 203.1 for opt-in
(90.5): 191.9 case-minutes of Graph and 296.3 of the other 113 entries. All 28 gate cases of Graph
above 10 s of golden time (58 in opt-in) are in this one shard. The 22.5-minute compare is the
serial type check of the large Graph outputs.

The speed re-measurement of the amendment above made this worse: it re-ran every case above 2 x,
each up to 240 s (golden) plus 216 s (candidate). If Graph slows down, all 28 Graph cases cross
2 x together: 28 x 456 s ≈ 213 minutes more in shard 8, past its 270-minute limit.

Decisions:

1. **Shards by measured cost.** `generate --shard i/n` deals the entries out by weight, heaviest
   first, each to the shard with the least weight so far (longest processing time first; ties go to
   the lower shard, then to the earlier entry). With equal weights this is the old every n-th entry.
   The weights are `corpus/shard-weights.json`, seconds per entry: the generator time of every case
   of the given labels, plus the type-check time of every comparison between two of them (since
   this amendment `compare` records `typeCheckMs` per case; the type checks are synchronous, so
   no other case runs meanwhile). The opt-in check is not counted (3.9 minutes in shard 8).
   `harness shard-weights --labels <a,b,...>` writes the table from whole-corpus results (an
   unsharded run, or `merge` of every shard; it refuses the results of one shard), and its
   `description` names what was counted. An entry not in the table gets the median weight; a
   sharded run without the table fails, so the largest documents are never dealt out by chance. A
   vitest checks that the committed table has a positive whole weight for every manifest entry.

   The committed table comes from the local full runs of 2026-11-03/04 of the fork base, the
   current build and its opt-in sets, stored under the labels of the scripts (`fork-base`,
   `current`, `current-opt-in`; 143,780 cases). It has no `upstream-7.13.0` run and no type-check
   time: those runs predate both. Graph beta weighs 1,271 s. With it the slowest shard is about
   1.00 of the average instead of 1.33, and the Graph shard holds 88 other entries (36.8 local
   minutes) instead of 113 (54.4). Estimate for CI: shard 8's 488 case-minutes drop to about 392,
   its generation wall time from about 124 to about 99 minutes, and the shard from 157 to about
   130 minutes. Not to 120: the local table
   underweights Graph (CI took 2.62 x the local time on Graph, 2.31 x on the rest, for fork-base)
   and leaves out the upstream run and the type checks, which are larger for Graph. With weights
   measured on CI for all four labels the slowest shard would be about 107 minutes; Graph alone is
   a floor of about 73 (about 48 of generation, about 25 of serial compare). So the next step is
   to regenerate the table from the merged results of a CI run (`compat-all` artifact) with
   `--labels fork-base,upstream-7.13.0,current,current-opt-in`, in its own commit.
2. **Merge by entry positions.** Shard sizes now differ by more than one, so `results/shard.json`
   lists each entry's position in the selected corpus. `merge` checks that the positions of all
   shards are 0 to N-1, each entry in one shard only; that each shard stores cases of its own
   entries only; that every option set has every entry in the generation, comparison and opt-in
   files; and writes the cases in the order of an unsharded run (option set, then entry position).
   The `.speed.json` files hold any number of cases per shard.
3. **A re-measurement decides only the case it ran.** The option sets of one document differ in
   output and cost (an `--enum` run can regress where the default run does not), so one case's
   second ratio says nothing about another case. `remeasure` runs a document's cases above 2 x
   again one at a time, the highest first ratio first. A cleared case (second ratio at most 2 x)
   lets the next case of the document run. The first case that the second run confirms (still
   above 2 x), or that has no second ratio (its re-run failed or timed out), fails the gate anyway;
   the document's remaining cases keep their first verdict without a second run, and a
   `speed_remeasurement_skipped` record (reason `document-confirmed`) names them. One Graph case
   costs about 63 s + 130 s ≈ 3.2 minutes.
4. **A time budget of 80 minutes** of generator time (`HARNESS_DEFAULTS.remeasureBudgetMs`),
   sized for a night of noise only. With the balanced assignment of the committed table, a shard
   holds at most 28 gate cases whose golden run takes at least 10 s on CI (estimated as local
   fork-base time x 2.62, the CI factor of Graph): the 28 option sets of Graph beta in one shard,
   of Graph v1.0 in another, and of one other document in a third. In the CI nightly run of
   2026-11-23 the 28 Graph beta runs took 29.1 minutes for fork-base and 43.4 for current: 72.4
   minutes. If noise lifts all 28 above 2 x and each clears on its second run, re-running them
   takes about that long, so the budget is 80 minutes. The 10 minutes of an earlier draft covered
   only a few of them and would have failed the rest on noise alone. No case is started once the
   re-runs have spent the budget; the cases left keep their failing first verdict, so the budget
   can only make the gate stricter, never let a slow case pass. A `speed_remeasurement_skipped`
   warning (reason `budget-spent`) names them per document, `.speed.json` stores them with their
   reason, and the gate line and the report count them on their own (`not re-measured: budget
   spent`). A real slowdown stops its document at the first confirmed case (about 3.2 minutes for
   a Graph case). The worst case is the budget plus the case in flight at its end: 240 s (golden
   limit) plus the candidate limit, max(120 s, 3 x the fork-base run of the case). That is
   3 x 72 s = 216 s only while golden runs stay at or below 72 s; then the worst case is about 87.6
   minutes, instead of about 213, and the Graph beta shard stays near 130 + 88 ≈ 218 minutes.
5. **No candidate re-run after a failed golden re-run:** without the golden time it measures
   nothing. A failed re-run logs its exit code, whether it timed out, and an excerpt of its error
   output. The scratch outputs (`remeasure/`) are removed when `remeasure` ends.
6. **No stale re-measurement.** `generate` removes the `.speed.json` files of its label with the
   other results of that label, so a re-measurement of an earlier run can never clear a new case.

The shard limit stays 270 minutes: 1.7 x the 157-minute shard now, about 2.1 x the estimate, and
above the estimate plus a spent re-measurement budget (about 218), below GitHub's 360.

Review trigger: the first nightly run with the balanced shards. If the slowest shard is still
above 120 minutes without its `remeasure` step (the re-runs are bounded apart, decision 4),
regenerate the table from that run's results (decision 1); if it then stays above 120, add shards.
Also when `speed_remeasurement_skipped` appears with reason `budget-spent`: raise the budget to
the sum of that run's `speed_remeasured` durations (golden plus candidate) in that shard; if the
shard then passes 270 minutes, split the option sets of its largest document across shards.
