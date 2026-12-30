---
"openapi-typesafe-react-query": patch
---

Fixes of the hooks:

- `useInfiniteQuery` types the page param (upstream [#2458](https://github.com/openapi-ts/openapi-typescript/issues/2458)).
- `useQuery` with an `initialData` that is never `undefined` types `data` without `undefined`, as
  TanStack Query does.
- `Parameters<typeof $api.queryOptions>` and the like take every operation, so code generic in the
  paths compiles (upstream [#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178)), and exported types such as `QueryKey` take the generated
  `interface paths` (upstream [#2267](https://github.com/openapi-ts/openapi-typescript/issues/2267)).
- A cancelled query stops its request also when the init has its own `signal`.
- Every page of `useInfiniteQuery` sends the `path` and `header` that a `params` class gives by a
  getter, as `useQuery` does; they were lost.
