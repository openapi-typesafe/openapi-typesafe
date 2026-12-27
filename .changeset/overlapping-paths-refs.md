---
"openapi-typesafe": patch
---

With `--path-params-as-types`, some documents with many `$ref`s into their paths are generated
faster. This holds where a path with a parameter covers a literal path that has another response,
such as `/users/{id}` beside `/users/me` or `/users/{active}/{id}` (a boolean `active`) beside
`/users/true/me`, or where two paths with parameters overlap, such as `/{a}/z` and `/{b}/z`. Each
`$ref` used to read every such pair of paths, and when paths overlap it also read every path once
for each other path. It now reads only the paths that may hold its own, so for these documents the
time grows in step with the number of paths.
