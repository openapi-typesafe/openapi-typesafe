---
"openapi-typesafe-react-query": patch
---

Different requests no longer share a cache entry, where one showed the data of the other. The query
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
