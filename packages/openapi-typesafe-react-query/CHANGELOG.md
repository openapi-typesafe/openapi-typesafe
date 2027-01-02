# openapi-typesafe-react-query

This package is a fork of `openapi-react-query`. The entries above `0.5.4` are releases of openapi-typesafe-react-query; `0.5.4` and the entries below it are the upstream history up to the fork point (upstream commit `d46a319a`), with `openapi-react-query` versions.

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.1

## 1.0.0

### Major Changes

- [#18](https://github.com/openapi-typesafe/openapi-typesafe/pull/18) [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd) Thanks [@fedorello](https://github.com/fedorello)! - First stable release of openapi-typesafe-react-query, the successor of openapi-react-query 0.5.4.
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

### Minor Changes

- [`ac9d082`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ac9d0821aba779b8effc6cf71efb0583cfaaaad6) Thanks [@freshgiammi](https://github.com/freshgiammi)! - Query keys are tagged with `DataTag`, so `queryClient.setQueryData()` and similar methods know the
  data and error types (upstream PR [#1950](https://github.com/openapi-ts/openapi-typescript/pull/1950)). The exported type `QueryKeyWithDataTag` names such a key in the
  declarations of a library that exports a `queryOptions` result.

- [#60](https://github.com/openapi-typesafe/openapi-typesafe/pull/60) [`fc5608a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fc5608afc7bb1ece3bb4201ff95e5ff3421a1dc1) Thanks [@fedorello](https://github.com/fedorello)! - New in the hooks; `isResponseError` and `keyScope` are under Major Changes:
  - The hooks accept the OpenAPI 3.2 `"query"` method.
  - `infiniteQueryKey(queryKey, pageParamName?)` writes the key of a `useInfiniteQuery` query from
    `queryOptions(...).queryKey`, typed as `InfiniteQueryKey`, for `getQueryData` and `setQueryData`.

### Patch Changes

- [#16](https://github.com/openapi-typesafe/openapi-typesafe/pull/16) [`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e) Thanks [@fedorello](https://github.com/fedorello)! - The type declarations keep their JSDoc, so editors show descriptions and mark deprecated exports.

- [#60](https://github.com/openapi-typesafe/openapi-typesafe/pull/60) [`fc5608a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fc5608afc7bb1ece3bb4201ff95e5ff3421a1dc1) Thanks [@fedorello](https://github.com/fedorello)! - A library built with `declaration: true` under pnpm or Yarn PnP that uses the hooks gets
  declarations that name `openapi-typesafe-fetch`, which it depends on: no TS2742 under pnpm, and no
  import that its users cannot resolve under Yarn PnP, as with openapi-react-query. Two limits of
  TanStack Query's own types stay; the docs give the fixes
  ([Libraries that export hooks](https://openapi-typesafe.github.io/openapi-typesafe/react-query/#libraries-that-export-hooks)).

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - Fixes of the hooks:
  - `useInfiniteQuery` types the page param (upstream [#2458](https://github.com/openapi-ts/openapi-typescript/issues/2458)).
  - `useQuery` with an `initialData` that is never `undefined` types `data` without `undefined`, as
    TanStack Query does.
  - `Parameters<typeof $api.queryOptions>` and the like take every operation, so code generic in the
    paths compiles (upstream [#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178)), and exported types such as `QueryKey` take the generated
    `interface paths` (upstream [#2267](https://github.com/openapi-ts/openapi-typescript/issues/2267)).
  - A cancelled query stops its request also when the init has its own `signal`.
  - Every page of `useInfiniteQuery` sends the `path` and `header` that a `params` class gives by a
    getter, as `useQuery` does; they were lost.

- [#67](https://github.com/openapi-typesafe/openapi-typesafe/pull/67) [`fbaded2`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fbaded241385d032d5b28d2c93d5e0a7d6ae292b) Thanks [@fedorello](https://github.com/fedorello)! - Different requests no longer share a cache entry, where one showed the data of the other. The query
  key now holds:
  - `Headers`, a `Map` or an iterator of headers, by the names and values they send, and `FormData`,
    `URLSearchParams`, `Blob`, `File`, `Map` and `Set` values by their content (a file by its type,
    size and name), also inside a body such as `{ image: file }`. They were all `{}`.
  - `NaN`, `Infinity`, an invalid `Date` and an `undefined` array item apart from `null`.
  - Parameters that a class gives by a getter or by inheritance, and objects with private state.

  Other query key fixes:
  - A `bigint` parameter, a circular body or a `toJSON` that throws no longer crashes the component
    while it renders: a `bigint` is sent, and the others give the query's `error`.
  - `invalidateQueries`, `setQueriesData` and other filters with the key of one query match that
    query only: with a `Date` they matched the queries of every other date, and with `NaN` or an
    inline function (`fetch`, a `middleware`) in the init they matched none.
  - An init that sends nothing, such as `{ params: { query: { cursor: undefined } } }`, has the key
    of no init, and header names have one key in any letter case.
- Updated dependencies [[`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd), [`b775891`](https://github.com/openapi-typesafe/openapi-typesafe/commit/b775891e2ac748aeab4cb3106c1df44a0b7ddf30), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`5837bac`](https://github.com/openapi-typesafe/openapi-typesafe/commit/5837baca3bbcd58bd132622d9a4723e97bc5a9bc), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`551c058`](https://github.com/openapi-typesafe/openapi-typesafe/commit/551c05889d32eaf1d328111e5c4d167e0337e5a4)]:
  - openapi-typesafe-fetch@1.0.0

## 1.0.0-rc.19

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.0-rc.19

## 1.0.0-rc.18

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.0-rc.18

## 1.0.0-rc.17

### Patch Changes

- [#207](https://github.com/openapi-typesafe/openapi-typesafe/pull/207) [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7) Thanks [@fedorello](https://github.com/fedorello)! - Query keys read headers as the fetch client now sends them: an array has the key of what it sends
  (`["a"]` that of `"a"`, `[]` that of no value, as it keeps the client's header), every iterable (a
  `Map`, `Headers`, `URLSearchParams`, pairs) by its pairs, so a repeated name lists both values, and
  an object with a `get` method and no iterator as a record. In `params.header`, a value that sends
  nothing (`[]`, `{}`, `[""]`, `["", null]`, `{ role: null }`, read by the client's own serializers)
  is skipped before names in two letter cases are matched, so `{ "X-Tenant": "a", "x-tenant": [] }`,
  which sends `a`, no longer shares the cache entry of a request that sends no tenant.

- [#207](https://github.com/openapi-typesafe/openapi-typesafe/pull/207) [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7) Thanks [@fedorello](https://github.com/fedorello)! - Every page of `useInfiniteQuery` sends the parameters that `useQuery` sends for the same init.
  `params` given as a class with `get path()` or `get header()`, or a query object that inherits its
  members, lost them on every page (`/items/%7Bid%7D?cursor=1`, no header). The page param goes in a
  new query object, so the one you passed is not changed. No hook sends a member of the init that
  the fetch client drops, as it spreads the init: a getter of an init class or an inherited member.
  `queryOptions`, `useQuery` and `mutate` sent and keyed one-shot `headers` from such a getter.
- Updated dependencies [[`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7), [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7), [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7)]:
  - openapi-typesafe-fetch@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- [#173](https://github.com/openapi-typesafe/openapi-typesafe/pull/173) [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756) Thanks [@fedorello](https://github.com/fedorello)! - Query keys of headers given as pairs follow the fetch client's rule for pairs: `null` removes the
  header, `undefined` sends nothing and an array value appends its items, so the key names the
  headers the request sends.

- [#173](https://github.com/openapi-typesafe/openapi-typesafe/pull/173) [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756) Thanks [@fedorello](https://github.com/fedorello)! - Headers given as `map.entries()`, a generator or a list with an iterator as a pair are sent by every
  request of a query: a refetch, a retry, the next page of `useInfiniteQuery` and a retry of
  `useMutation`. Before, only the first request sent them. They are now part of the query key, so
  queries with different such headers no longer share a cache entry.

- [#173](https://github.com/openapi-typesafe/openapi-typesafe/pull/173) [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756) Thanks [@fedorello](https://github.com/fedorello)! - Query keys read `params` the way the fetch client reads them to send them. A `query`, `path` or
  `header` record behind a getter of a class, a path value behind a getter (a DTO whose `id` reads a
  private field), and inherited members of a query record are now in the key, so two requests that
  send different URLs no longer share a cache entry.
- Updated dependencies [[`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756), [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756), [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756)]:
  - openapi-typesafe-fetch@1.0.0-rc.16

## 1.0.0-rc.15

### Patch Changes

- [#164](https://github.com/openapi-typesafe/openapi-typesafe/pull/164) [`6bb1cc5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6bb1cc500b09cfff6af81cd8d3d2080646e27aa0) Thanks [@fedorello](https://github.com/fedorello)! - Headers given as a one-shot iterator, such as `map.entries()` or a generator, are sent again by
  queries. The query key read them first and used them up, so the request sent none of those
  headers. The key now reads only headers it can read again (an array, a `Map`, a `Set`, `Headers`,
  `URLSearchParams` or `FormData`) and leaves the others out; pass a `Headers`, a `Map` or a plain
  object to have them in the key.

- [#164](https://github.com/openapi-typesafe/openapi-typesafe/pull/164) [`6bb1cc5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6bb1cc500b09cfff6af81cd8d3d2080646e27aa0) Thanks [@fedorello](https://github.com/fedorello)! - Query keys read `headers` exactly as the fetch client sends them. Headers given as a `Map` with a
  `null` value (which removes the header) and with the text `"null"` shared one key, and so did
  `undefined` (which sends nothing) and `"undefined"`; each now has its own key. `Headers` that
  repeat a name keep its last value, as the client sets it, and headers that are not an object,
  which the client skips, are left out of the key.

- [#164](https://github.com/openapi-typesafe/openapi-typesafe/pull/164) [`6bb1cc5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6bb1cc500b09cfff6af81cd8d3d2080646e27aa0) Thanks [@fedorello](https://github.com/fedorello)! - A query key tells a `Map` or a `Set` by what it really is, not by its type tag. A class of yours
  whose tag says `Set` or `Map` while its data is in its own members (and that does not iterate
  its contents) was keyed as an empty collection, so two requests with different data shared one
  cache entry; it is now keyed by its own members, as JSON sends it. A `Map` or a `Set` made in
  another realm (an iframe, `node:vm`, a Jest environment) keeps its own members in the key beside
  its contents, as one of this realm does. MobX observable maps and sets keep their keys.
- Updated dependencies [[`19d10c1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/19d10c1e0b7be1e24a694657b46d92fae1da63e8), [`19d10c1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/19d10c1e0b7be1e24a694657b46d92fae1da63e8)]:
  - openapi-typesafe-fetch@1.0.0-rc.15

## 1.0.0-rc.14

### Patch Changes

- [#153](https://github.com/openapi-typesafe/openapi-typesafe/pull/153) [`d62ac4f`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d62ac4f3695dabbae2184fc79a181796af1d91e4) Thanks [@fedorello](https://github.com/fedorello)! - A query key of a body or a parameter value nested thousands of objects deep no longer depends on
  the JavaScript stack. Such a key was cut at a depth that changed from call to call, so the same
  body could get a new key and a new request, and two bodies that differed deep down shared one
  cache entry. The part of a value more than 100 objects deep is now listed under `"(deeper)"` in
  the key.

- [#158](https://github.com/openapi-typesafe/openapi-typesafe/pull/158) [`589fcc6`](https://github.com/openapi-typesafe/openapi-typesafe/commit/589fcc6d40ca7a4d783435305629fc2d23088e37) Thanks [@fedorello](https://github.com/fedorello)! - A header pair in a query key must be a list of exactly a name and a value, as `Headers` requires.
  A string, a number, or a list of one or three items is no pair: the headers are left out of the
  key, as the docs say, and no longer share a key with a valid pair.

- [#153](https://github.com/openapi-typesafe/openapi-typesafe/pull/153) [`d62ac4f`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d62ac4f3695dabbae2184fc79a181796af1d91e4) Thanks [@fedorello](https://github.com/fedorello)! - `NaN` and the string `"NaN"` in `params` no longer share a cache entry, and neither do the
  infinities and a bigint with their text: a JSON `querySerializer` sends them differently. Such a
  number is now `{ "(number)": "NaN" }` in the query key.

- [#153](https://github.com/openapi-typesafe/openapi-typesafe/pull/153) [`d62ac4f`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d62ac4f3695dabbae2184fc79a181796af1d91e4) Thanks [@fedorello](https://github.com/fedorello)! - A MobX observable `Set` or `Map` in `params` or a body no longer sends requests without end from
  an `observer` component. Its query key read the collection's own state, which MobX changes each
  time the collection is read, so every render had a new key. A value that is a `Map` or a `Set`
  by its type tag only is now keyed by its contents alone.
- Updated dependencies [[`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59), [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59), [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59)]:
  - openapi-typesafe-fetch@1.0.0-rc.14

## 1.0.0-rc.13

### Patch Changes

- [#146](https://github.com/openapi-typesafe/openapi-typesafe/pull/146) [`94a3836`](https://github.com/openapi-typesafe/openapi-typesafe/commit/94a383676781ef64637b3ee7157dadc83f6c847d) Thanks [@fedorello](https://github.com/fedorello)! - A function inside a request body, such as an arrow function field of a class, is no longer part of
  the query key. `invalidateQueries`, `getQueriesData` and `setQueriesData` with the key of a later
  render, or after `hydrate`, now find the query.

- [#146](https://github.com/openapi-typesafe/openapi-typesafe/pull/146) [`94a3836`](https://github.com/openapi-typesafe/openapi-typesafe/commit/94a383676781ef64637b3ee7157dadc83f6c847d) Thanks [@fedorello](https://github.com/fedorello)! - A `Map` or `Set` in a body or in `params` is part of the query key by its contents, so requests
  with different `Map`s or `Set`s, which a custom `querySerializer` or `bodySerializer` sends
  differently, no longer share one cache entry.

- [#146](https://github.com/openapi-typesafe/openapi-typesafe/pull/146) [`94a3836`](https://github.com/openapi-typesafe/openapi-typesafe/commit/94a383676781ef64637b3ee7157dadc83f6c847d) Thanks [@fedorello](https://github.com/fedorello)! - A query key no longer throws while the component renders for a value it cannot read: a circular
  body, a body member whose `toJSON` or getter throws, a revoked `Proxy`, a `toJSON` or `toISOString`
  getter that throws, or header pairs with an item that is no pair. Such a value is left out of the
  key, and the request reports the error as the query error.

- The query key of a whole body with its own `toJSON` holds the body's own members in
  `bodyFields`, as a form or multipart body sends them, with a function member left out:
  `{ x: 1, toJSON: () => "j" }` has the `bodyFields` `{ x: 1 }` instead of `"j"`. This changed
  in this release without an entry of its own.
- Updated dependencies [[`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a), [`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a), [`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a)]:
  - openapi-typesafe-fetch@1.0.0-rc.13

## 1.0.0-rc.12

### Patch Changes

- [#137](https://github.com/openapi-typesafe/openapi-typesafe/pull/137) [`f9af3e5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f9af3e532983952cce222e09ea26dd216d122626) Thanks [@fedorello](https://github.com/fedorello)! - Query keys read `params` and its `query`, `path` and `header` records by their members also when
  they are class instances, as the fetch client sends them. Such a record with `NaN` no longer
  shares a cache entry with `null`, a bigint in it no longer crashes the component, and
  `setQueriesData` with the key of one date no longer writes into the queries of other dates.

- [#137](https://github.com/openapi-typesafe/openapi-typesafe/pull/137) [`f9af3e5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f9af3e532983952cce222e09ea26dd216d122626) Thanks [@fedorello](https://github.com/fedorello)! - Query keys write header names in lower case and in their order, as `Headers` sends them, so
  `{ "X-A": "1", "x-a": "2" }` and the same headers in reverse order, which send different values,
  no longer share a cache entry. Header names in keys are now always lower case.

- [#137](https://github.com/openapi-typesafe/openapi-typesafe/pull/137) [`f9af3e5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f9af3e532983952cce222e09ea26dd216d122626) Thanks [@fedorello](https://github.com/fedorello)! - Query keys leave out functions in the init (`fetch`, serializers, the hooks of a `middleware`).
  With an inline function, `invalidateQueries`, `setQueriesData` and `getQueriesData` with the key
  of a later render, or after `hydrate`, missed the query.

- [#137](https://github.com/openapi-typesafe/openapi-typesafe/pull/137) [`f9af3e5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f9af3e532983952cce222e09ea26dd216d122626) Thanks [@fedorello](https://github.com/fedorello)! - An `undefined` item in a parameter array (`[1, undefined]`) has a query key of its own, apart
  from `[1, null]`, which a `qs` serializer sends differently. Keys with such an item, also in a
  body, now stay the same after `dehydrate` and `hydrate`, so filters still find their queries.

- [#137](https://github.com/openapi-typesafe/openapi-typesafe/pull/137) [`f9af3e5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f9af3e532983952cce222e09ea26dd216d122626) Thanks [@fedorello](https://github.com/fedorello)! - A parameter or header value whose `toJSON`, `toString`, `toISOString` or getter throws, or that
  refers back to itself, no longer crashes the component while it renders: the key leaves that
  part out, and the request reports the error as a query error.
- Updated dependencies [[`68ce29a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/68ce29ad4b8f8490d38990af62bbc830b54df015), [`68ce29a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/68ce29ad4b8f8490d38990af62bbc830b54df015)]:
  - openapi-typesafe-fetch@1.0.0-rc.12

## 1.0.0-rc.11

### Patch Changes

- [#129](https://github.com/openapi-typesafe/openapi-typesafe/pull/129) [`18ab395`](https://github.com/openapi-typesafe/openapi-typesafe/commit/18ab395b56be05e2fc58675f9f21c8d943000dde) Thanks [@fedorello](https://github.com/fedorello)! - A `bigint` in a parameter, a header or a form or multipart body no longer crashes the component
  with "Do not know how to serialize a BigInt": the query key holds it as the text that is sent.

- [#129](https://github.com/openapi-typesafe/openapi-typesafe/pull/129) [`18ab395`](https://github.com/openapi-typesafe/openapi-typesafe/commit/18ab395b56be05e2fc58675f9f21c8d943000dde) Thanks [@fedorello](https://github.com/fedorello)! - Query keys hold the values of plain `headers` as the text that is sent: `new Number(5)` and
  `new Number(6)` no longer share a cache entry, and a `Date` or `URL` header is keyed by the text
  `Headers` sends for it.

- [#129](https://github.com/openapi-typesafe/openapi-typesafe/pull/129) [`18ab395`](https://github.com/openapi-typesafe/openapi-typesafe/commit/18ab395b56be05e2fc58675f9f21c8d943000dde) Thanks [@fedorello](https://github.com/fedorello)! - Query keys tell apart object parameter values that keep their state outside their own members,
  such as a `URL`, a Temporal value or a value object with private fields: the key also holds what
  their `toJSON` returns and their text, which a `querySerializer` or `pathSerializer` set on the
  fetch client may send. Two such values no longer share a cache entry, and `invalidateQueries` or
  `setQueriesData` with the key of one no longer matches the other. An invalid `Date` parameter no
  longer shares the key of a `null` one.
- Updated dependencies [[`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02), [`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02), [`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02)]:
  - openapi-typesafe-fetch@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- [#121](https://github.com/openapi-typesafe/openapi-typesafe/pull/121) [`6e37855`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6e37855a17f7cce607c283c4118b838e743c4a2b) Thanks [@fedorello](https://github.com/fedorello)! - `infiniteQueryKey(key)` with a TanStack Query `QueryKey`, or a key of another length than the keys
  of `queryOptions`, is typed as a readonly array that ends with `"infinite"`. It was `never`.

- [#121](https://github.com/openapi-typesafe/openapi-typesafe/pull/121) [`6e37855`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6e37855a17f7cce607c283c4118b838e743c4a2b) Thanks [@fedorello](https://github.com/fedorello)! - `invalidateQueries`, `setQueriesData` and `removeQueries` with the `queryKey` of one query now
  match only that query when its request holds a `Date`, a `Number`, `Boolean` or `String` object, or
  another object with a `toJSON`. Such a value was kept in the key as an object without members, and
  TanStack Query's filters compare objects by their members, so `setQueriesData` for one date also
  wrote into the queries of every other date. In a body the key now holds the value's JSON form; in
  query, path and header parameters and in headers, the text the fetch client sends (a `Date` as its
  ISO text).

- [#121](https://github.com/openapi-typesafe/openapi-typesafe/pull/121) [`6e37855`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6e37855a17f7cce607c283c4118b838e743c4a2b) Thanks [@fedorello](https://github.com/fedorello)! - `NaN`, `Infinity` and `-Infinity` in query, path and header parameters, in headers and in form or
  multipart fields no longer share the query key of `null` and of each other. The fetch client sends
  them as the text `NaN` or `Infinity` (and nothing for `null`), so these different requests showed
  one another's data. A query with `NaN` in its key now also matches itself in
  `invalidateQueries({ queryKey })`.

- [#121](https://github.com/openapi-typesafe/openapi-typesafe/pull/121) [`6e37855`](https://github.com/openapi-typesafe/openapi-typesafe/commit/6e37855a17f7cce607c283c4118b838e743c4a2b) Thanks [@fedorello](https://github.com/fedorello)! - `createClient(fetchClient, { keyScope })` and the `pageParamName` option of `useInfiniteQuery`
  accept `undefined` under `exactOptionalPropertyTypes`, so a wrapper can pass its own optional
  option on (`{ keyScope: options.keyScope }`). `undefined` counts as left out, as it already did at
  run time.
- Updated dependencies [[`e635904`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e6359045a637d6edd0addf58b6703aabb2f3fceb), [`e635904`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e6359045a637d6edd0addf58b6703aabb2f3fceb)]:
  - openapi-typesafe-fetch@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- [#112](https://github.com/openapi-typesafe/openapi-typesafe/pull/112) [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2) Thanks [@fedorello](https://github.com/fedorello)! - Code that is generic in the path compiles again. `SuccessResponse`, `ErrorResponse`,
  `ErrorResponseJSON` and the `data` and `error` of `FetchResponse` for `Paths[Path]` gave the whole
  `responses` map next to the response bodies, so assigning them to the bodies failed with TS2322.
  They give the bodies now. This also fixes the error type of hook wrappers generic in the path.

- [#113](https://github.com/openapi-typesafe/openapi-typesafe/pull/113) [`eb04649`](https://github.com/openapi-typesafe/openapi-typesafe/commit/eb0464964981a30d3dc36ba15b91f7d18c157c8c) Thanks [@fedorello](https://github.com/fedorello)! - New `infiniteQueryKey(queryKey, pageParamName?)` writes the key of a `useInfiniteQuery` query
  from `queryOptions(...).queryKey`, typed as `InfiniteQueryKey`, for `getQueryData` and
  `setQueryData`. `[...queryKey, "infinite"]` gives the same key but does not type-check as an
  `InfiniteQueryKey`.

- [#113](https://github.com/openapi-typesafe/openapi-typesafe/pull/113) [`eb04649`](https://github.com/openapi-typesafe/openapi-typesafe/commit/eb0464964981a30d3dc36ba15b91f7d18c157c8c) Thanks [@fedorello](https://github.com/fedorello)! - A `Number`, `Boolean` or `String` object in a body (`new Number(1)`), as the whole body or inside
  it, also from another realm, is keyed by its value again, as JSON sends it. Such bodies with
  different values had the same query key (`{}`), so a second query showed the first one's data.

- [#113](https://github.com/openapi-typesafe/openapi-typesafe/pull/113) [`eb04649`](https://github.com/openapi-typesafe/openapi-typesafe/commit/eb0464964981a30d3dc36ba15b91f7d18c157c8c) Thanks [@fedorello](https://github.com/fedorello)! - A body object with a `toJSON` sent as `multipart/form-data` or `application/x-www-form-urlencoded`
  now gets its own query key for each set of fields. The key held only what `toJSON` returns, while
  the form body sends the object's own fields, so two uploads of different files shared one cache
  entry. The key now holds the object's fields too, in `bodyFields`.

- [#113](https://github.com/openapi-typesafe/openapi-typesafe/pull/113) [`eb04649`](https://github.com/openapi-typesafe/openapi-typesafe/commit/eb0464964981a30d3dc36ba15b91f7d18c157c8c) Thanks [@fedorello](https://github.com/fedorello)! - A typed array inside a JSON body is keyed as JSON sends it. It was keyed by its bytes, so
  `{ a: new Uint8Array([0, 1]) }` and `{ a: new Uint16Array([256]) }` shared a query key although
  they send `{"a":{"0":0,"1":1}}` and `{"a":{"0":256}}`. A whole bytes body is still keyed by its
  bytes.
- Updated dependencies [[`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2), [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2), [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2)]:
  - openapi-typesafe-fetch@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- [#104](https://github.com/openapi-typesafe/openapi-typesafe/pull/104) [`9522871`](https://github.com/openapi-typesafe/openapi-typesafe/commit/9522871194184d8a7c9f2f556a40702a5d1ff5f3) Thanks [@fedorello](https://github.com/fedorello)! - A body that is not an object literal, such as an instance of a form class, an object made with
  `Object.create` or one from another realm, is now part of the query key by the members the fetch
  client sends, with a `File` in it by its type, size and name. Before, such a multipart body held
  every file as `{}`, so a query for a second file showed the cached result of the first.

- [#104](https://github.com/openapi-typesafe/openapi-typesafe/pull/104) [`9522871`](https://github.com/openapi-typesafe/openapi-typesafe/commit/9522871194184d8a7c9f2f556a40702a5d1ff5f3) Thanks [@fedorello](https://github.com/fedorello)! - A React Native `FormData` body is now part of the query key by its fields, the parts its
  `getParts` gives (each field's name and text, or the `uri`, `name` and `type` of a file). React Native's FormData has no
  `entries`, so before every such body of one path had the same key and showed the same result.

- [#104](https://github.com/openapi-typesafe/openapi-typesafe/pull/104) [`9522871`](https://github.com/openapi-typesafe/openapi-typesafe/commit/9522871194184d8a7c9f2f556a40702a5d1ff5f3) Thanks [@fedorello](https://github.com/fedorello)! - `useInfiniteQuery` with a `pageParamName` other than `"cursor"` now has it in its query key, as
  `[method, path, init, "infinite", { pageParamName }]`. Two infinite queries that differed only in
  `pageParamName` send different requests but shared one cache entry, so the second showed the
  pages of the first. Keys of queries with the default name stay the same.
- Updated dependencies [[`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721)]:
  - openapi-typesafe-fetch@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- [#97](https://github.com/openapi-typesafe/openapi-typesafe/pull/97) [`d2bac1c`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d2bac1c48c46b8cc39f516645c2fef1cfe9473db) Thanks [@fedorello](https://github.com/fedorello)! - An init whose `params` or `headers` send nothing now has the query key of no init:
  `{ params: {} }`, `{ params: { query: { cursor: undefined } } }`, `{ params: { query: filters } }`
  with `filters` undefined, and `{ headers: { "X-Tenant": undefined } }`. Each had its own key, so
  `setQueryData`, `getQueryData` and server prefetches of one were not seen by the others, and each
  fetched again. `null`, `[]` and `{}` parameter values still count, and so does an empty JSON body.

- [#97](https://github.com/openapi-typesafe/openapi-typesafe/pull/97) [`d2bac1c`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d2bac1c48c46b8cc39f516645c2fef1cfe9473db) Thanks [@fedorello](https://github.com/fedorello)! - A `File`, `Blob`, bytes, `FormData` or `URLSearchParams` value inside an object or array body,
  such as a multipart body written as `{ image: file }`, is now part of the query key by its
  content (a file by its type, size and name). Every file had the same key before, so a query for
  a second file showed the cached result of the first. The key names the kinds of such values in
  `bodyType`, by member name or index (`{ image: "Blob" }`).
- Updated dependencies [[`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5), [`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5), [`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5)]:
  - openapi-typesafe-fetch@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- [#89](https://github.com/openapi-typesafe/openapi-typesafe/pull/89) [`ebb5b46`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ebb5b46684bc20b78727d295924189c02d2287ce) Thanks [@fedorello](https://github.com/fedorello)! - Keep one query key for a `FormData` or `File` body built while the component renders (the file's date in the key made a new request on every render), name a raw body's kind in `bodyType` so it never shares a key with a JSON body of the same shape, and leave out init fields set to `undefined`, so `{ headers: undefined }` has the same key as no init.
- Updated dependencies [[`dfb0fe3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/dfb0fe3c61a75d2b8ca512577f4b699049171a64)]:
  - openapi-typesafe-fetch@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- [#67](https://github.com/openapi-typesafe/openapi-typesafe/pull/67) [`fbaded2`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fbaded241385d032d5b28d2c93d5e0a7d6ae292b) Thanks [@fedorello](https://github.com/fedorello)! - Two requests no longer share a cache entry: the init in a query key has its `headers` as a plain
  object of the names and values they send (a `Headers` object hashed as `{}` before), a
  `URLSearchParams`, `FormData`, `Blob` or bytes body by its content (hashed as `{}` before too), and
  the `baseUrl` of the fetch client, so two clients with different base URLs get their own entries.
  `createClient(fetchClient, { keyScope })` puts a name for the API in the keys instead of the base
  URL: give the server and the browser the same one when they reach the API by different URLs, so
  the browser reads the data the server rendered.
  Read keys from `queryOptions(...).queryKey`; `[method, path]` still matches every query. Each
  request is sent with the init of its own call, and stops when the query is cancelled also when the
  init has its own `signal`. `useQuery` with an `initialData` that is never `undefined` types `data`
  as defined, as TanStack Query does.
- Updated dependencies [[`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`fbaded2`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fbaded241385d032d5b28d2c93d5e0a7d6ae292b), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`a74608e`](https://github.com/openapi-typesafe/openapi-typesafe/commit/a74608ec36b0a938594e0d0fac10c9fb222c1742), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95)]:
  - openapi-typesafe-fetch@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- [#60](https://github.com/openapi-typesafe/openapi-typesafe/pull/60) [`fc5608a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fc5608afc7bb1ece3bb4201ff95e5ff3421a1dc1) Thanks [@fedorello](https://github.com/fedorello)! - The hooks name the helper types through `openapi-typesafe-fetch`, and `openapi-typesafe-helpers`
  is no longer a dependency. A library built with `declaration: true` under pnpm or Yarn PnP that
  uses the hooks gets declarations that name `openapi-typesafe-fetch`, which it depends on: no TS2742
  ("cannot be named without a reference to …/openapi-typesafe-helpers") under pnpm, and no
  `import("openapi-typesafe-helpers")` that its users cannot resolve under Yarn PnP.
  openapi-react-query fails the same way. TanStack Query's own types keep two limits in a file that
  does not import `@tanstack/react-query`: TS2742 under pnpm with TypeScript 5.4 (5.5 and later
  work), and `import("@tanstack/query-core")` under Yarn PnP; the react-query docs ("Libraries that
  export hooks") give the fixes.

- [#56](https://github.com/openapi-typesafe/openapi-typesafe/pull/56) [`1b565d3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/1b565d347fd84c09b7e660ebcb4c130a0df8df24) Thanks [@fedorello](https://github.com/fedorello)! - A library that exports a `$api.queryOptions(...)` result gets declarations that its users can
  read: the tagged `queryKey` is typed with the exported `QueryKeyWithDataTag` (TanStack Query's
  type of that name, for every version of the peer range). The declarations spelled out TanStack's
  `[dataTagSymbol]` keys without an import, so the library's users failed with TS2304, or got `any`
  from `queryClient.getQueryData(options.queryKey)` with `skipLibCheck`.
- Updated dependencies [[`bc4d41d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bc4d41d870d13fdb5eb1303744e5235308cdc2bb), [`1c8af0d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/1c8af0dc371ae8be5b595b055ee1ebc53916088f), [`2afc816`](https://github.com/openapi-typesafe/openapi-typesafe/commit/2afc816881dab23d3dd8fe4d1a2d20456dd917f8), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c), [`bc4d41d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bc4d41d870d13fdb5eb1303744e5235308cdc2bb), [`1c8af0d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/1c8af0dc371ae8be5b595b055ee1ebc53916088f), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c)]:
  - openapi-typesafe-fetch@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.0-rc.3
  - openapi-typesafe-helpers@1.0.0-rc.3

## 1.0.0-rc.2

### Major Changes

- [#18](https://github.com/openapi-typesafe/openapi-typesafe/pull/18) [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd) Thanks [@fedorello](https://github.com/fedorello)! - First stable release of openapi-typesafe-react-query, the successor of openapi-react-query 0.5.4.
  Its peer dependency is now `openapi-typesafe-fetch` instead of `openapi-fetch`, next to
  `@tanstack/react-query` 5.80 or newer. From 1.0 the package follows semver.

  Changes that can need work when you move from openapi-react-query 0.5.4:
  - `engines.node` is `>=22`.
  - Queries and mutations fail on every non-OK response, also one without a body or with a falsy
    body such as `0` (upstream [#2070](https://github.com/openapi-ts/openapi-typescript/issues/2070), [#2531](https://github.com/openapi-ts/openapi-typescript/issues/2531)).
  - `useInfiniteQuery` has its own key, `[...queryKey, "infinite"]`, so it no longer shares a cache
    entry with `useQuery` (upstream [#2184](https://github.com/openapi-ts/openapi-typescript/issues/2184)). Prefix matches still work; code that uses the exact
    key must append `"infinite"`.
  - An `undefined` page param is left out of the request; it was sent as `0` (upstream [#2715](https://github.com/openapi-ts/openapi-typescript/issues/2715),
    [#2340](https://github.com/openapi-ts/openapi-typescript/issues/2340)).

### Patch Changes

- [#16](https://github.com/openapi-typesafe/openapi-typesafe/pull/16) [`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e) Thanks [@fedorello](https://github.com/fedorello)! - The type declarations keep their JSDoc, so editors show descriptions and mark deprecated exports.
- Updated dependencies [[`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e), [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd), [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd), [`5837bac`](https://github.com/openapi-typesafe/openapi-typesafe/commit/5837baca3bbcd58bd132622d9a4723e97bc5a9bc), [`5837bac`](https://github.com/openapi-typesafe/openapi-typesafe/commit/5837baca3bbcd58bd132622d9a4723e97bc5a9bc), [`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e)]:
  - openapi-typesafe-helpers@1.0.0-rc.2
  - openapi-typesafe-fetch@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- [#11](https://github.com/openapi-typesafe/openapi-typesafe/pull/11) [`578bd5d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/578bd5df6e6937cc3a8870a78ff84bfa6837f0b7) Thanks [@fedorello](https://github.com/fedorello)! - The CommonJS declarations (`dist/index.d.cts`) now say what `require()` returns, as in
  openapi-fetch and openapi-react-query they did not. For the fetch client it is
  `{ default, ...named }`: `import createClient = require("openapi-typesafe-fetch")` type-checked
  and then failed at runtime with "createClient is not a function"; use `.default` or a default
  import. For the react-query client it is `createClient` itself; the exported types next to its
  `export =` were an error (TS2309) with `skipLibCheck: false`, and are now in a namespace merged with
  the function, so `import type { QueryKey } from "openapi-typesafe-react-query"` still works. Default
  imports and ES modules do not change.

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - The data types of `useQuery`, `useSuspenseQuery` and `queryOptions` say `null` for a successful
  response without a body, the value `queryFn` gives. A 204 was typed `undefined`, which the query
  data never is (upstream [#2464](https://github.com/openapi-typesafe/openapi-typesafe/issues/2464)). `select` gets `Body | null` for an operation with a 200 and a 204.
  `useInfiniteQuery` and `useMutation` are unchanged.

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - `useQuery`, `useSuspenseQuery` and `queryOptions` give `data: null` for every successful response
  without a body. Only a 204 and `Content-Length: 0` did; an empty chunked body and a HEAD request
  gave `undefined`, and TanStack Query failed with "Query data cannot be undefined" (upstream [#2234](https://github.com/openapi-typesafe/openapi-typesafe/issues/2234)).

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - `useInfiniteQuery` types the page param: `lastPageParam` and `data.pageParams` get the type of
  `initialPageParam` together with the return types of `getNextPageParam` and
  `getPreviousPageParam`. They were `unknown` (upstream [#2458](https://github.com/openapi-typesafe/openapi-typesafe/issues/2458), PR [#2459](https://github.com/openapi-typesafe/openapi-typesafe/issues/2459)). An annotated
  `lastPageParam`, such as `(lastPage, allPages, lastPageParam: number) => lastPageParam + 1`, now
  compiles. Where no type can be inferred (a return computed from an unannotated `lastPageParam`,
  or only `undefined`), the page param stays `unknown`, so code that compiled still compiles. It
  stays `unknown` in `placeholderData` too, so `placeholderData: (previousData) => previousData`
  compiles.

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - `Parameters<typeof $api.queryOptions>` (and of `useQuery`, `useSuspenseQuery` and the fetch
  client's `request`) takes the arguments of every operation; its path was `never` (upstream [#2178](https://github.com/openapi-typesafe/openapi-typesafe/issues/2178)).
  `PathsWithMethod<paths, HttpMethod>` is now every path that has some method; a known method or set
  of methods still gives the paths that have each of them, as before. Code that is generic in the
  paths, such as swr-openapi's hooks, compiles as with openapi-typescript's helpers. The init in those parameters is required when some operation
  requires one (`IsInitOptional`), so a helper passes `{}` for a path that needs none. A single call
  is checked as before, also with a union of paths or methods.
  `ReturnType` of these generic functions stays `any`; the `queryOptions` docs show what to use.

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - The method types take the generated `interface paths`: `UseQueryMethod`, `UseSuspenseQueryMethod`,
  `UseInfiniteQueryMethod`, `UseMutationMethod`, `QueryOptionsFunction`, `QueryKey`,
  `InfiniteQueryKey`, `ClientMethod` and `ClientRequestMethod` required
  `Record<string, Record<HttpMethod, {}>>`, which an interface does not satisfy (TS2344, upstream
  [#2267](https://github.com/openapi-typesafe/openapi-typesafe/issues/2267)). They now take any `Paths`, like `OpenapiQueryClient` and `Client`. `PathOperation` is the
  new exported lookup of an operation; `MaybeOptionalInit` takes any key as its location.
- Updated dependencies [[`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`578bd5d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/578bd5df6e6937cc3a8870a78ff84bfa6837f0b7), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01)]:
  - openapi-typesafe-fetch@1.0.0-rc.1
  - openapi-typesafe-helpers@1.0.0-rc.1

## 1.0.0-rc.0

### Minor Changes

- [`551c058`](https://github.com/openapi-typesafe/openapi-typesafe/commit/551c05889d32eaf1d328111e5c4d167e0337e5a4) Thanks [@fedorello](https://github.com/fedorello)! - The OpenAPI 3.2 `QUERY` method: `HttpMethod` includes `"query"`, the fetch client has
  `client.QUERY(url, { body })` (also through `request("query", …)` and the path-based client), and
  the react-query hooks accept `"query"`. A `Record<HttpMethod, …>` written by hand needs a `query`
  entry. The path-based client maps only HTTP method keys, so `parameters` no longer shows up as a
  `PARAMETERS()` call that always failed.

- [`d094aa4`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d094aa498157bb8b898b4d97100391058a72d9b9) Thanks [@fedorello](https://github.com/fedorello)! - `useInfiniteQuery` gets its own query key, `[...queryKey, "infinite"]` (type
  `InfiniteQueryKey`), so `useQuery` and `useInfiniteQuery` for the
  same request no longer share a cache entry and crash (openapi-typescript [#2184](https://github.com/openapi-typesafe/openapi-typesafe/issues/2184)). `[method, path]`
  and the `queryOptions` key still match it as a prefix in `invalidateQueries`; code that reads or
  writes the infinite entry with the exact `queryOptions` key must append `"infinite"`.

  An `undefined` page param, such as the first page with `initialPageParam: undefined`, is left out
  of the request instead of being sent as `0` (openapi-typescript [#2715](https://github.com/openapi-typesafe/openapi-typesafe/issues/2715), [#2340](https://github.com/openapi-typesafe/openapi-typesafe/issues/2340)). ADR-022.

### Patch Changes

- [`e49344a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e49344a208fb3bb38cd86f62c1395f8f7ca950f6) Thanks [@fedorello](https://github.com/fedorello)! - Packages contain only their build output, sources for source maps, the CLI, and the README, license and changelog. Coverage reports, local logs and tool configs are no longer packed.

- [`ac9d082`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ac9d0821aba779b8effc6cf71efb0583cfaaaad6) Thanks [@freshgiammi](https://github.com/freshgiammi)! - Tag generated querykeys with `DataTag`, allowing us to infer the return type (data/error) associated with a given queryKey, making methods like `queryClient.setQueryData()` type-safe.

- [`dd39753`](https://github.com/openapi-typesafe/openapi-typesafe/commit/dd3975356a6ac13075fe7e64c1f8c357dbc658d7) Thanks [@fedorello](https://github.com/fedorello)! - Queries, infinite queries and mutations fail on every non-OK response. Before, a 4xx/5xx response without a body (`error: undefined`) or with a falsy body such as `0` counted as success (ADR-013). Fixes upstream [#2070](https://github.com/openapi-typesafe/openapi-typesafe/issues/2070), [#2531](https://github.com/openapi-typesafe/openapi-typesafe/issues/2531) (as [#2829](https://github.com/openapi-typesafe/openapi-typesafe/issues/2829) proposed).
- Updated dependencies [[`16f572f`](https://github.com/openapi-typesafe/openapi-typesafe/commit/16f572fd582fbabe058abad2604ffb3299ddc97a), [`2b3671f`](https://github.com/openapi-typesafe/openapi-typesafe/commit/2b3671f126f78e24ead7ad785a55b79540ae9092), [`e49344a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e49344a208fb3bb38cd86f62c1395f8f7ca950f6), [`b775891`](https://github.com/openapi-typesafe/openapi-typesafe/commit/b775891e2ac748aeab4cb3106c1df44a0b7ddf30), [`bb9d754`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bb9d754cbb4133ac1ae09f1a340af455f9482ecc), [`4091466`](https://github.com/openapi-typesafe/openapi-typesafe/commit/40914664dd3d9aba10c2720a78d226ba9355e5ba), [`3786df3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/3786df3482727d6b728b7409ebc9ee8b66f3b97c), [`551c058`](https://github.com/openapi-typesafe/openapi-typesafe/commit/551c05889d32eaf1d328111e5c4d167e0337e5a4), [`77e1425`](https://github.com/openapi-typesafe/openapi-typesafe/commit/77e1425ac5b45833f2a69e12448056292f71803f), [`63275f8`](https://github.com/openapi-typesafe/openapi-typesafe/commit/63275f86ff7ba855338f09f87fb9567c8ed91300), [`d5dcbb3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5dcbb3f38e4d583334977c50db92461085d4a11), [`4ddbce1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/4ddbce1079976752abb426e79d27a744f9fe1cb3), [`f8ac0d6`](https://github.com/openapi-typesafe/openapi-typesafe/commit/f8ac0d6e8f35d317ccb41758b7a2f3dc1ecf1f87)]:
  - openapi-typesafe-fetch@1.0.0-rc.0
  - openapi-typesafe-helpers@1.0.0-rc.0

## 0.5.4

### Patch Changes

- Updated dependencies [[`9350ddf`](https://github.com/openapi-ts/openapi-typescript/commit/9350ddfcd44b661a5288667ebfcf298868dd9784), [`a690e52`](https://github.com/openapi-ts/openapi-typescript/commit/a690e526b7693479bc2f2f002d71a020fa5e4e16)]:
  - openapi-fetch@0.17.0
  - openapi-typescript-helpers@0.1.0

## 0.5.3

### Patch Changes

- Updated dependencies [[`9002418`](https://github.com/openapi-ts/openapi-typescript/commit/90024185c7a251b5dbedd148e4eb5d15b95409c8)]:
  - openapi-fetch@0.16.0

## 0.5.2

### Patch Changes

- [#2519](https://github.com/openapi-ts/openapi-typescript/pull/2519) [`681ac87`](https://github.com/openapi-ts/openapi-typescript/commit/681ac876c4c5c20ad27c43b0960aabdbc247c59a) Thanks [@sacha-c](https://github.com/sacha-c)! - fixes mutation results type

## 0.5.1

### Patch Changes

- Updated dependencies [[`8f96eb5`](https://github.com/openapi-ts/openapi-typescript/commit/8f96eb50f5ec060e2e9100e9a43d3fe98e9795c5)]:
  - openapi-fetch@0.15.0

## 0.5.0

### Minor Changes

- [#2310](https://github.com/openapi-ts/openapi-typescript/pull/2310) [`e66b5ce`](https://github.com/openapi-ts/openapi-typescript/commit/e66b5ce63bfcdc57c6ee942e5ed4e7667e64c290) Thanks [@drwpow](https://github.com/drwpow)! - Build package with unbuild to improve CJS support

### Patch Changes

- Updated dependencies [[`e66b5ce`](https://github.com/openapi-ts/openapi-typescript/commit/e66b5ce63bfcdc57c6ee942e5ed4e7667e64c290)]:
  - openapi-fetch@0.14.0

## 0.4.2

### Patch Changes

- [#2235](https://github.com/openapi-ts/openapi-typescript/pull/2235) [`694522a`](https://github.com/openapi-ts/openapi-typescript/commit/694522a7ccf90767e9de29c786794f8ddcbc08bd) Thanks [@wheelebin](https://github.com/wheelebin)! - React query handle 204 or zero content length
- Updated dependencies [[`81c031d`](https://github.com/openapi-ts/openapi-typescript/commit/81c031da8584ed49b033ebfc67bbb3e1ca258699)]:
  - openapi-fetch@0.13.8

## 0.4.1

### Patch Changes

- Updated dependencies [[`30c6da8`](https://github.com/openapi-ts/openapi-typescript/commit/30c6da800a00bda87da66dea6d04807e1379f06a)]:
  - openapi-fetch@0.13.7

## 0.4.0

### Minor Changes

- [#2169](https://github.com/openapi-ts/openapi-typescript/pull/2169) [`a76801c`](https://github.com/openapi-ts/openapi-typescript/commit/a76801cdc04fe9d2c28756a050861c6e673aa325) Thanks [@awmichel](https://github.com/awmichel)! - [#2169](https://github.com/openapi-ts/openapi-typescript/pull/2169): Infer returned `data` type from `select` option when used with the `useInfiniteQuery` method.

## 0.3.2

### Patch Changes

- Updated dependencies [[`4966560`](https://github.com/openapi-ts/openapi-typescript/commit/4966560790ad49fabb06d718115a82a779a5b74a)]:
  - openapi-fetch@0.13.6

## 0.3.1

### Patch Changes

- Updated dependencies [[`ebe56f3`](https://github.com/openapi-ts/openapi-typescript/commit/ebe56f337561bfdd1bf1abdc56ba3d2f48c4d393)]:
  - openapi-fetch@0.13.5

## 0.3.0

### Minor Changes

- [#1881](https://github.com/openapi-ts/openapi-typescript/pull/1881) [`ccbc2e3`](https://github.com/openapi-ts/openapi-typescript/commit/ccbc2e3f68ced4d3038b9003064fe449925b55dc), [#2117](https://github.com/openapi-ts/openapi-typescript/pull/2117) [`3ef38b8`](https://github.com/openapi-ts/openapi-typescript/commit/3ef38b8b9371bc2a2ade202a6dc864b765446305) Thanks [@jungwoo3490](https://github.com/jungwoo3490), [@lukasedw](https://github.com/lukasedw)! - Implements useInfiniteQuery() in openapi-react-query

### Patch Changes

- [#2120](https://github.com/openapi-ts/openapi-typescript/pull/2120) [`efea325`](https://github.com/openapi-ts/openapi-typescript/commit/efea32521ffa1557547a0000051cc73157be5a61) Thanks [@drwpow](https://github.com/drwpow)! - Fix minor type error with latest version of TanStack Query

- [#2061](https://github.com/openapi-ts/openapi-typescript/pull/2061) [`6871e73`](https://github.com/openapi-ts/openapi-typescript/commit/6871e73b4c004560ba514d19c0f1f948ba63f5c8) Thanks [@kevmo314](https://github.com/kevmo314)! - Drop init argument when not needed in query key

- [#2114](https://github.com/openapi-ts/openapi-typescript/pull/2114) [`0c35b32`](https://github.com/openapi-ts/openapi-typescript/commit/0c35b321778afe0705d7fd7a8375c4e10d5f95c2) Thanks [@kerwanp](https://github.com/kerwanp)! - [#2098](https://github.com/openapi-ts/openapi-typescript/pull/2098): Fix CJS type issues by pointing to proper d.ts file

- [#1945](https://github.com/openapi-ts/openapi-typescript/pull/1945) [`248195d`](https://github.com/openapi-ts/openapi-typescript/commit/248195df11f186e379005d487ad9113c3bdd32a9) Thanks [@freshgiammi](https://github.com/freshgiammi)! - Add MethodResponse to get the return type of an endpoint from an `OpenapiQueryClient` client.

- Updated dependencies []:
  - openapi-fetch@0.13.4

## 0.2.10

### Patch Changes

- [#2105](https://github.com/openapi-ts/openapi-typescript/pull/2105) [`af0e72f`](https://github.com/openapi-ts/openapi-typescript/commit/af0e72f16f1515f2953a719d7f58c76ec27637ea) Thanks [@HagenMorano](https://github.com/HagenMorano)! - [#1845](https://github.com/openapi-ts/openapi-typescript/pull/2105): The return value of the `select` property is now considered when inferring the `data` type.

## 0.2.9

### Patch Changes

- Updated dependencies [[`5935cd2`](https://github.com/openapi-ts/openapi-typescript/commit/5935cd25a05d3ec1f4c8bf222d65395a0b9ae5b4)]:
  - openapi-fetch@0.13.4

## 0.2.8

### Patch Changes

Refresh of 0.2.7; corrupted package

## 0.2.7

### Patch Changes

- Updated dependencies [[`7081842`](https://github.com/openapi-ts/openapi-typescript/commit/70818420c1cd6ca2ad2529bf2d7936bd01f3ef42)]:
  - openapi-fetch@0.13.2

## 0.2.6

### Patch Changes

- Updated dependencies [[`35c576c`](https://github.com/openapi-ts/openapi-typescript/commit/35c576c8b2852f66e641014d13ffcfdeb21e98a1)]:
  - openapi-fetch@0.13.1

## 0.2.5

### Patch Changes

- [#1975](https://github.com/openapi-ts/openapi-typescript/pull/1975) [`621792f`](https://github.com/openapi-ts/openapi-typescript/commit/621792f23b0b8830949f3c1e25fe480557016b9a) Thanks [@HugeLetters](https://github.com/HugeLetters)! - - Fixed empty value check in queryFn: only throws error for undefined, other falsy values are allowed
  - Fixed empty value check in mutationFn: allow falsy values

## 0.2.4

### Patch Changes

- [#1952](https://github.com/openapi-ts/openapi-typescript/pull/1952) [`455b735`](https://github.com/openapi-ts/openapi-typescript/commit/455b73527c788918d665a3d607e8ac240a4e5e52) Thanks [@zsugabubus](https://github.com/zsugabubus)! - Fix return type inference for `queryOptions()` when used inside `useQuery` or `useSuspenseQuery`.

- [#1952](https://github.com/openapi-ts/openapi-typescript/pull/1952) [`455b735`](https://github.com/openapi-ts/openapi-typescript/commit/455b73527c788918d665a3d607e8ac240a4e5e52) Thanks [@zsugabubus](https://github.com/zsugabubus)! - Narrow `queryFn` returned by `queryOptions()` to be a function.

## 0.2.3

### Patch Changes

- Updated dependencies [[`06163a2`](https://github.com/openapi-ts/openapi-typescript/commit/06163a2030eaf8d0579f624d86481e1205aef396)]:
  - openapi-typescript-helpers@0.0.15
  - openapi-fetch@0.12.5

## 0.2.2

### Patch Changes

- Updated dependencies [[`abfad56`](https://github.com/openapi-ts/openapi-typescript/commit/abfad5659183f95f705598dc52ae2dfe7a18ec04)]:
  - openapi-typescript-helpers@0.0.14
  - openapi-fetch@0.12.4

## 0.2.1

### Patch Changes

- Updated dependencies [[`d14aa65`](https://github.com/openapi-ts/openapi-typescript/commit/d14aa65207b8abd1f369965bbd32ebb581e8d741)]:
  - openapi-fetch@0.12.3

## 0.2.0

### Minor Changes

- [#1858](https://github.com/openapi-ts/openapi-typescript/pull/1858) [`29bd162`](https://github.com/openapi-ts/openapi-typescript/commit/29bd162dccf441abbb33f07c6158410fd81a85d7) Thanks [@zsugabubus](https://github.com/zsugabubus)! - Introduce `queryOptions` that can be used as a building block to integrate with `useQueries`/`fetchQueries`/`prefetchQueries`… etc.

## 0.1.7

### Patch Changes

- Updated dependencies [[`e39d11e`](https://github.com/openapi-ts/openapi-typescript/commit/e39d11e5ac4e7f5fc2ce81e8a6d7792f91a6551a)]:
  - openapi-fetch@0.12.2

## 0.1.6

### Patch Changes

- Updated dependencies [[`efaa1e2`](https://github.com/openapi-ts/openapi-typescript/commit/efaa1e23b9cb0901fe026e48fbb4b347f0c95507)]:
  - openapi-fetch@0.12.1

## 0.1.5

### Patch Changes

- [#1864](https://github.com/openapi-ts/openapi-typescript/pull/1864) [`899b157`](https://github.com/openapi-ts/openapi-typescript/commit/899b1575968334bc55aa402ea1419bc5db801391) Thanks [@zsugabubus](https://github.com/zsugabubus)! - Pass down signal to fetch function this way `useQuery` and `useSuspenseQuery` can cancel queries.

- Updated dependencies []:
  - openapi-fetch@0.12.0

## 0.1.4

### Patch Changes

- Updated dependencies [[`b893c44`](https://github.com/openapi-ts/openapi-typescript/commit/b893c44f4290917f24c2ef7cda106c540df9cb3d)]:
  - openapi-fetch@0.12.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`2a4b067`](https://github.com/openapi-ts/openapi-typescript/commit/2a4b067f43f7e0b75aecbf5c2fb3013a4e96e591), [`0e42cbb`](https://github.com/openapi-ts/openapi-typescript/commit/0e42cbb98e2a023c33685de65ab0b8dbf82cc4b3)]:
  - openapi-fetch@0.11.2

## 0.1.2

### Patch Changes

- [#1833](https://github.com/openapi-ts/openapi-typescript/pull/1833) [`cec023d`](https://github.com/openapi-ts/openapi-typescript/commit/cec023d3461c79ca355a88366949d0f6382e4e2a) Thanks [@ngraef](https://github.com/ngraef)! - Fix identification of required properties when `strictNullChecks` is disabled

- Updated dependencies [[`091e71a`](https://github.com/openapi-ts/openapi-typescript/commit/091e71ad4bf805be32261a53524f320c2fa42690), [`cec023d`](https://github.com/openapi-ts/openapi-typescript/commit/cec023d3461c79ca355a88366949d0f6382e4e2a)]:
  - openapi-fetch@0.11.1
  - openapi-typescript-helpers@0.0.12

## 0.1.1

### Patch Changes

- Updated dependencies [[`a956d5d`](https://github.com/openapi-ts/openapi-typescript/commit/a956d5d8480834402536283ee2f24ce8086698dc)]:
  - openapi-fetch@0.11.0

## 0.1.0

### Minor Changes

- [#1814](https://github.com/openapi-ts/openapi-typescript/pull/1814) [`2a044d0`](https://github.com/openapi-ts/openapi-typescript/commit/2a044d029ec089e391703a4cdc1340f3b5c1b543) Thanks [@yoshi2no](https://github.com/yoshi2no)! - feat: Allow passing a queryClient as an argument to the `useQuery`, `useMutation`, and `useSuspenseQuery` methods

### Patch Changes

- Updated dependencies [[`f21c05b`](https://github.com/openapi-ts/openapi-typescript/commit/f21c05b9afcc89ee6ef73edab4045620b410eb01), [`ba0d595`](https://github.com/openapi-ts/openapi-typescript/commit/ba0d595556661053b5ef310afafec4fcc116e206)]:
  - openapi-fetch@0.10.6

## 0.0.3

### Patch Changes

- Updated dependencies [[`7698546`](https://github.com/openapi-ts/openapi-typescript/commit/76985467402dc52d705902c21159387ddaff3519)]:
  - openapi-fetch@0.10.5

## 0.0.2

### Patch Changes

- Updated dependencies [[`bcc9222`](https://github.com/openapi-ts/openapi-typescript/commit/bcc92223c83ba074316e17534a173fee8da9cd41)]:
  - openapi-typescript-helpers@0.0.11
  - openapi-fetch@0.10.4

## 0.0.1

### Patch Changes

- [#1717](https://github.com/openapi-ts/openapi-typescript/pull/1717) [`335530c`](https://github.com/openapi-ts/openapi-typescript/commit/335530c4f8f966d0154f19504585c462f5f5a409) Thanks [@kerwanp](https://github.com/kerwanp)! - Initial release

- Updated dependencies [[`335530c`](https://github.com/openapi-ts/openapi-typescript/commit/335530c4f8f966d0154f19504585c462f5f5a409), [`335530c`](https://github.com/openapi-ts/openapi-typescript/commit/335530c4f8f966d0154f19504585c462f5f5a409)]:
  - openapi-fetch@0.10.3
  - openapi-typescript-helpers@0.0.10
