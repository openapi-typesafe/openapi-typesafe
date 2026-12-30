---
"openapi-typesafe-fetch": patch
"openapi-typesafe-helpers": patch
---

Response types (`data`, `error`, `SuccessResponse`, `ErrorResponse` and their `JSON` forms) follow
what the client returns:

- With no 2XX response, `data` is typed with the `default` response, not `undefined` (upstream
  [#1862](https://github.com/openapi-ts/openapi-typescript/issues/1862)).
- A status is a success or an error by its first digit, as `response.ok` reads it: a declared 205,
  208 or 226 types `data`, and a 419 or a 3XX types `error`; they were left out. New helper types
  `SuccessStatusKey` and `ErrorStatusKey`.
- A union of paths or of operations gives the union of each one's types; `error` was `undefined`,
  and a path without a response body lost the `data` of the others.
- A client made with `` createClient<paths, `${string}/json`>() `` and the JSON helpers take every
  JSON media type (`application/problem+json`, `application/json; charset=utf-8`). A response that is
  not JSON no longer adds its whole `content` map: an error is a `string`, a success is left out.
- Code generic in the path can assign the types to the response bodies; it failed with TS2322.
- Hand-written types with an optional status (`404?:`) or optional `responses` keep their bodies.
