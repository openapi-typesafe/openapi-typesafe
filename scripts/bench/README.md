# Speed benchmark

`speed.mjs` compares the generator with a base CLI on the same machine: the fork base
(`openapi-typescript` 7.13.0) or an older release of `openapi-typesafe`. The 1.0 release asks for
at least the fork base's speed on large documents, with no clearly higher peak memory.

```sh
pnpm build
npm install --prefix /tmp/fork-base openapi-typescript@7.13.0
node scripts/bench/speed.mjs \
  --base /tmp/fork-base/node_modules/openapi-typescript/bin/cli.js \
  graph-beta.json cloudflare.json
```

- `--ours <cli.js>`: the CLI to measure, by default this checkout's
  `packages/openapi-typesafe/bin/cli.js`.
- `--runs <n>`: runs per CLI, document and option set (3 by default). The table shows medians.
- `--options <name>`: one option set, repeatable: `default`, `path-params-as-types`,
  `enum-values` (all three by default).

Each run is a fresh `node` process. The runs alternate between the two CLIs, so a change in the
machine's load hits both alike. CPU time is the user and system time of all threads of the run,
which the run reports itself (`usage-recorder.mjs`); peak memory is its maximum resident set size.

Read the ratios, not the seconds, and compare only numbers from one batch. On a busy machine CPU
time swings by 30% or more between runs of the same build; run more runs, or run when the machine
is idle. For this reason the script never fails, and no CI job runs it. The guards that run in CI
count operations instead (`packages/openapi-typesafe/test/growth/`).
