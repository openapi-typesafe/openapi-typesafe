---
"openapi-typesafe-migrate": patch
---

Give a step for the config of another tool that names an old package.

A lint rule that bans `openapi-fetch` in `biome.json`, or an entry for `openapi-typescript` in
`knip.json`, `renovate.json` or the `eslintConfig` field of a `package.json`, stops working without a word
once the package has its new name. The report names each such file and its lines; the file itself
is not changed.
