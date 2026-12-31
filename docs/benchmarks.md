---
title: Benchmarks
description: >-
  Generation speed, memory and client size of openapi-typesafe compared with openapi-typescript
  7.13 and openapi-fetch 0.17.
---

# Benchmarks

How openapi-typesafe compares with the packages it replaces: the published
`openapi-typescript@7.13.0`, `openapi-fetch@0.17.0` and `openapi-react-query@0.5.4`. Where
openapi-typesafe is slower or larger, the table says so. Every number here comes from
[`tools/bench`](https://github.com/openapi-typesafe/openapi-typesafe/tree/main/tools/bench), which
you can run yourself; timings depend on the machine, so compare the columns, not the absolute
values with your own.

## Generator speed

Measured on 2026-12-31 with the code of openapi-typesafe 1.0.0, by the
[`bench` workflow][bench-workflow] on a GitHub Actions runner, which does nothing else meanwhile.

Sizes on this page are decimal: 1 kB = 1,000 bytes, 1 MB = 1,000,000 bytes, 1 GB =
1,000,000,000 bytes. Only the machine's RAM is given in GiB (2^30 bytes), as the system reports it.

Machine: Intel Xeon Platinum 8573C, 16 GiB RAM, Linux 7.0.0-1024-azure, Node.js 24.24.0.
Median of 7 runs after 1 warm-up run; default options; peak RSS is the median of the per-run peaks.

| Document | Input | openapi-typesafe 1.0.0: time | openapi-typescript 7.13.0: time | Time difference | openapi-typesafe 1.0.0: peak RSS | openapi-typescript 7.13.0: peak RSS |
|---|---|---|---|---|---|---|
| Petstore (expanded) | 5 kB | 283 ms | 405 ms | 30% faster | 100.2 MB | 150.3 MB |
| OpenAI (YAML) | 4.3 MB | 1.9 s | 1.9 s | 2% slower | 333.4 MB | 393.6 MB |
| Stripe | 8.3 MB | 1.9 s | 2.0 s | 5% faster | 409.0 MB | 455.7 MB |
| GitHub REST | 13.9 MB | 3.0 s | 3.0 s | 1% faster | 554.3 MB | 582.8 MB |
| Cloudflare | 27.6 MB | 6.2 s | 6.3 s | 2% faster | 1060.3 MB | 1049.2 MB |
| Microsoft Graph beta | 74.1 MB | 15.2 s | 24.5 s | 38% faster | 2152.2 MB | 1648.9 MB |

Each run is the whole CLI in a fresh Node.js process (`openapi-typesafe <document> -o <file>`,
default options), as a user or a CI job runs it: start-up, loading and bundling the document with
Redocly, building the types, printing and writing the file. The two generators take turns within
each round, so a busy phase of the machine slows both alike. openapi-typescript 7.13.0 runs with
TypeScript 5.9.3, its supported peer.

A second run on another runner at the same time gave time differences within 2 percentage points
of these.

What the table shows:

- **Small documents: openapi-typesafe is faster** (Petstore: 283 ms against 405 ms) and uses less
  memory, because it does not load the TypeScript compiler. A CI job that generates types from a
  few small documents gets the start-up difference on every run.
- **Documents of 4 to 28 MB: about the same time**, from 5% faster (Stripe) to 3% slower (OpenAI)
  over both runs. Differences this small are close to the noise.
- **Very large documents: openapi-typesafe is faster**, by more than a third on Microsoft Graph
  beta (15.2 s against 24.5 s).
- **Memory:** openapi-typesafe needs less on the four smaller documents and 1% more on Cloudflare.
  On Microsoft Graph beta it needs more: 2.15 GB against 1.65 GB, and 1.85 GB against 1.64 GB in
  the second run.

## Client size

| Package | Minified | Minified + gzip |
| --- | ---: | ---: |
| `openapi-typesafe-fetch` 1.0.0 | 11.93 kB | 4.50 kB |
| `openapi-fetch` 0.17.0 | 7.36 kB | 2.82 kB |
| `openapi-typesafe-react-query` 1.0.0 | 9.26 kB | 3.54 kB |
| `openapi-react-query` 0.5.4 | 1.02 kB | 0.50 kB |

Measured with [size-limit](https://github.com/ai/size-limit) and the settings of the bundle budget
that CI enforces: the package bundled with all its dependencies (it has none) and minified. The
React Query bindings leave out `@tanstack/react-query`, `react` and the fetch client.

Both packages are larger than the ones they replace, and the difference is code that fixes
behavior, not new features you have to opt into:

- **openapi-typesafe-fetch** (+4.6 kB minified, +1.7 kB gzipped): request bodies told apart by
  their type, header parameters in the OpenAPI `simple` style, nested values serialized instead of
  sent as `[object Object]`, an empty body handled by `parseAs`, the query placed before a URL
  fragment, an `Error` from another realm reported in `onError`, and more. Each fix and its size
  cost is recorded in [ADR-013][adr-013], [ADR-030][adr-030] and [ADR-041][adr-041], and listed
  under [Client fixes](./migration-guide.md#client-fixes).
- **openapi-typesafe-react-query** (+8.2 kB minified, +3.0 kB gzipped): openapi-react-query puts
  the request init into the query key as it is, so two different requests could share one cache
  entry (a `Headers` object hashes as `{}`, a function as nothing, two clients with different
  `baseUrl`s get the same keys), and `useQuery` ignored TanStack Query's abort signal. The keys
  now describe the request that is sent, and the signals are merged
  ([ADR-046][adr-046] and its amendments).

The budgets in the root `package.json` fail CI when a bundle grows past them.

## Client run time

The overhead of one request through the client, with `fetch` replaced by a stub that answers at
once, so no network time is included (`vitest bench`, operations per second, higher is better).
The two numbers are the two runs of the workflow, on the same machines as above.

| Benchmark | `openapi-typesafe-fetch` | `openapi-fetch` 0.17.0 |
| --- | ---: | ---: |
| Create a client | 4,689,000 and 3,527,000 ops/s | 3,300,000 and 2,991,000 ops/s |
| `GET` with a URL only | 114,000 and 100,000 ops/s | 126,000 and 116,000 ops/s |
| `GET` with headers | 97,000 and 97,000 ops/s | 77,000 and 97,000 ops/s |

A plain `GET` was 10% to 14% slower than with openapi-fetch. A `GET` with headers was as fast or
faster; the runs differ too much to say more. One call takes about 10 to 15 microseconds either
way, far below the time of any real network request. The bench also includes other clients
(`openapi-typescript-fetch`, `axios`, `feature-fetch`).

## Run it yourself

The [`tools/bench` README][bench-readme] has the commands. In short: build the packages,
download the corpus and the baseline once with the compatibility harness, then `pnpm bench` runs
without network access and prints the table above.

[bench-workflow]: https://github.com/openapi-typesafe/openapi-typesafe/blob/main/.github/workflows/bench.yml
[adr-013]: https://github.com/openapi-typesafe/openapi-typesafe/blob/main/adr/013-client-behavior-fixes.md
[adr-030]: https://github.com/openapi-typesafe/openapi-typesafe/blob/main/adr/030-client-fixes-from-rc1-acceptance.md
[adr-041]: https://github.com/openapi-typesafe/openapi-typesafe/blob/main/adr/041-parameter-values-and-json-parse-errors.md
[adr-046]: https://github.com/openapi-typesafe/openapi-typesafe/blob/main/adr/046-query-keys-name-the-request.md
[bench-readme]: https://github.com/openapi-typesafe/openapi-typesafe/tree/main/tools/bench
