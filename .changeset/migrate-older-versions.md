---
"openapi-typesafe-migrate": patch
---

Say so when a dependency is older than the versions openapi-typesafe continues.

The migration of openapi-typescript 6, or of openapi-fetch before 0.17, also brings the upstream changes
since that version. The report now lists such dependencies, once per file, with the version to update to
first. For a generator older than 6 it also says that `-c` named the Prettier config, which
openapi-typesafe reads as the Redocly config.
