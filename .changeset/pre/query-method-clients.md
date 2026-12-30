---
"openapi-typesafe-fetch": minor
---

New in the client:

- The OpenAPI 3.2 `QUERY` method: `client.QUERY()`.
- `createClient` takes a `FormData` class next to `Request`. With undici, pass
  `createClient({ fetch, Request, FormData })` from the package.
- `client.baseUrl` (read-only): the `baseUrl` option without its trailing slash, or `""`.
- `randomID()`, which openapi-fetch exported at runtime only, is declared, so TypeScript code can
  import it.
