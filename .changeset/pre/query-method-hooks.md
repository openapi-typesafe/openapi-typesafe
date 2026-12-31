---
"openapi-typesafe-react-query": minor
---

New in the hooks; `isResponseError` and `keyScope` are under Major Changes:

- The hooks accept the OpenAPI 3.2 `"query"` method.
- `infiniteQueryKey(queryKey, pageParamName?)` writes the key of a `useInfiniteQuery` query from
  `queryOptions(...).queryKey`, typed as `InfiniteQueryKey`, for `getQueryData` and `setQueryData`.
