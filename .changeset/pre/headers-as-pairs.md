---
"openapi-typesafe-fetch": patch
---

Request and response fixes; those that change what a working call sends are under Major Changes:

- Headers given as a list of pairs (`[["x-t", "1"]]`), a `Map`, `map.entries()`, a generator or a
  `URLSearchParams` are sent; pairs became headers named `0`, `1`, …, and the others sent nothing.
  They follow the rule of a record: `null` removes a header, `undefined` sends nothing.
- A query parameter that serializes to nothing (an empty object, a `null` item) is left out without
  a stray `&` (`a=1&&b=2`). So is a `URL` object, which openapi-fetch refused: pass `url.href`.
- The query of a path with a fragment (`/docs#intro`) goes before the `#`; it was added after it,
  so it was never sent.
- A `FormData` body with a hand-set `multipart/form-data` header gets its boundary; the server could
  not split the parts.
- A success body that is not JSON, such as the HTML page of a proxy, throws a `SyntaxError` that
  names the status, the `Content-Type` and the length of the body and says which `parseAs` to set.
  It does not quote the body, which can hold a secret.
- Middleware request ids come from a counter, not `Math.random()`, for Next.js prerendering
  (upstream [#2486](https://github.com/openapi-ts/openapi-typescript/issues/2486)).
- The error for a nested value in a path parameter names `pathSerializer()`, not
  `querySerializer()`.
