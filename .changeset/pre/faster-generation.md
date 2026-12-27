---
"openapi-typesafe": patch
---

Generation of large documents is faster, with or without `--path-params-as-types` and
`--enum-values`. Microsoft Graph beta now takes about half the CPU time of 1.0.0-rc.16, and up to
a third less than openapi-typescript 7.13.0. Cloudflare takes about the same time as
openapi-typescript 7.13.0. The output does not change.
