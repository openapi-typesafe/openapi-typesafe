---
"openapi-typesafe-helpers": major
---

First stable release of openapi-typesafe-helpers, the successor of openapi-typescript-helpers
0.1.0. From 1.0 the package follows semver.

Changes that can need work when you move from openapi-typescript-helpers 0.1.0:

- `engines.node` is `>=22`.
- `HttpMethod` includes `"query"`: a hand-written `Record<HttpMethod, …>` needs a `query` entry.
- `SuccessResponse`, `ErrorResponse`, `SuccessResponseJSON` and `ErrorResponseJSON` of an operation
  that is a type parameter (`Op extends { responses: any }`) no longer fit any type: check the
  value before you use it. Callers still get the types of their operations.
- `SuccessResponseJSON` and `ErrorResponseJSON` no longer give the whole `content` map of a response
  whose media types do not end in `/json`: they give the schema of any JSON media type
  (`application/problem+json`), `string` for an error that is not JSON, and nothing for a success
  that is not JSON. Code that indexed the map (`error["text/html"]`) must use the value itself.
- `Readable` and `Writable` keep a tuple as a tuple; it became an array, so a plain array no longer
  fits it.
- `openapi-typesafe-fetch` declares the helper types in its `helpers` entry, and this package
  re-exports them, so it depends on the client. A library built with `declaration: true` under
  Yarn PnP that depends only on this package, and exports an inferred type that prints a helper
  type, gets `import("openapi-typesafe-fetch/helpers")` in its declarations: add
  `openapi-typesafe-fetch` to its dependencies, or annotate the type.
