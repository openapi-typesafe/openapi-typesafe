---
"openapi-typesafe-react-query": patch
---

A library built with `declaration: true` under pnpm or Yarn PnP that uses the hooks gets
declarations that name `openapi-typesafe-fetch`, which it depends on: no TS2742 under pnpm, and no
import that its users cannot resolve under Yarn PnP, as with openapi-react-query. Two limits of
TanStack Query's own types stay; the docs give the fixes
([Libraries that export hooks](https://openapi-typesafe.github.io/openapi-typesafe/react-query/#libraries-that-export-hooks)).
