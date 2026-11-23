---
"openapi-typesafe-react-query": patch
---

Query keys read headers as the fetch client now sends them: an array has the key of what it sends
(`["a"]` that of `"a"`, `[]` that of no value, as it keeps the client's header), every iterable (a `Map`, `Headers`,
`URLSearchParams`, pairs) by its pairs, so a repeated name lists both values, and an object with a
`get` method and no iterator as a record. In `params.header`, a value that sends nothing (`[]`,
`{}`, `[""]`, `["", null]`, `{ role: null }`, read by the client's own serializers) is skipped before names in two letter cases are matched, so
`{ "X-Tenant": "a", "x-tenant": [] }`, which sends `a`, no longer shares the cache entry of a
request that sends no tenant.
