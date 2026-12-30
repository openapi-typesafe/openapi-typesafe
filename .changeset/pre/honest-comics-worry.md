---
"openapi-typesafe-react-query": minor
---

Query keys are tagged with `DataTag`, so `queryClient.setQueryData()` and similar methods know the
data and error types (upstream PR [#1950](https://github.com/openapi-ts/openapi-typescript/pull/1950)). The exported type `QueryKeyWithDataTag` names such a key in the
declarations of a library that exports a `queryOptions` result.
