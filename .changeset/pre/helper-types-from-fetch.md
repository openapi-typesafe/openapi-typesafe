---
"openapi-typesafe-fetch": minor
---

The client declares the helper types (`PathsWithMethod`, `FilterKeys`, `SuccessResponse`, …) in its
`openapi-typesafe-fetch/helpers` entry and has no runtime dependency. `openapi-typesafe-helpers`
re-exports the same types, so the names of both packages mix. A library built with
`declaration: true` under pnpm or Yarn PnP gets declarations that name a package it depends on: no
TS2742 under pnpm, and no import that its users cannot resolve under Yarn PnP, as with
openapi-fetch. The main entry exports the names of openapi-fetch and two types: `PathOperation`,
the operation of a method on a path, which a wrapper generic in its path needs to declare its
result, and `CustomFetchClientOptions`, the options of a client with a `fetch` of other types.
