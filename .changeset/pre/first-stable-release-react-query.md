---
"openapi-typesafe-react-query": major
---

First stable release of openapi-typesafe-react-query, the successor of openapi-react-query 0.5.4.
Its peer dependency is now `openapi-typesafe-fetch` instead of `openapi-fetch`, next to
`@tanstack/react-query` 5.80 or newer. From 1.0 the package follows semver.

Changes that can need work when you move from openapi-react-query 0.5.4:

- `engines.node` is `>=22`.
- Queries and mutations fail on every non-OK response, also one without a body or with a falsy
  body such as `0` (upstream [#2070](https://github.com/openapi-ts/openapi-typescript/issues/2070), [#2531](https://github.com/openapi-ts/openapi-typescript/issues/2531)). Without an error body (an empty `503` from a
  proxy, a JSON `null` body, or a status whose operation declares no content) they throw a
  `ResponseError` with `status` and `response`, whose message names the status, not the URL.
- The `error` type of every hook and of `queryOptions` is the error body, `ResponseError`, or
  TanStack Query's `DefaultError` (`Error`), since a network error, an abort, a body that is not
  JSON or a middleware error reaches `error` too (upstream
  [#2151](https://github.com/openapi-ts/openapi-typescript/issues/2151),
  [#2372](https://github.com/openapi-ts/openapi-typescript/issues/2372)). Narrow with
  `error instanceof Error` before you read a field of the body, and with the new export
  `isResponseError(error)` before you read `status`; `error.message` still compiles when the body
  has a `message`. Exported types `ResponseError` and `QueryError`. With a registered
  `defaultError: unknown` the `error` type is `unknown`, as for TanStack Query's own hooks; the
  same checks narrow it.
- A query key holds the request as it is sent, with the fetch client's `baseUrl`, when it has one:
  `["get", "/pets"]` is now `["get", "/pets", { baseUrl: "https://…" }]`. `[method, path]` still
  matches every query as a prefix, but code that reads or writes one entry with a key written out
  (`setQueryData(["get", "/pets"], …)`) must take the key from `queryOptions(...).queryKey`. If your
  server renders with another base URL than the browser, give both
  `createClient(fetchClient, { keyScope: "…" })`, or the browser fetches again.
- `useInfiniteQuery` has its own key, `[...queryKey, "infinite"]`, so it no longer shares a cache
  entry with `useQuery` (upstream [#2184](https://github.com/openapi-ts/openapi-typescript/issues/2184)). A `pageParamName` other than `"cursor"` follows it as
  `{ pageParamName }`. Prefix matches still work; code that uses the exact key must take it from
  the new `infiniteQueryKey(queryKey, pageParamName?)`.
- An `undefined` page param is left out of the request; it was sent as `0` (upstream [#2715](https://github.com/openapi-ts/openapi-typescript/issues/2715),
  [#2340](https://github.com/openapi-ts/openapi-typescript/issues/2340)). If your server needs the first page number, set
  `initialPageParam: 0`.
- Queries give `data: null` for every successful response without a body, not only for a 204 or
  `Content-Length: 0`; TanStack Query rejected the `undefined` of the others (upstream [#2234](https://github.com/openapi-ts/openapi-typescript/issues/2234),
  [#2464](https://github.com/openapi-ts/openapi-typescript/issues/2464)). The type says so: `data` of an operation that also declares a response without a
  body is `Pet | null | undefined`, so `const pet: Pet | undefined = data` needs `data ?? undefined`.
  Mutations still give `undefined`.
