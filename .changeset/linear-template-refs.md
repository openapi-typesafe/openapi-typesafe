---
"openapi-typesafe": patch
---

With `--path-params-as-types`, a document with many `$ref`s into paths that have path parameters
is generated faster. The time for each `$ref` now grows with the length of its path times the
number of paths it may match, not with the number of all paths, and a long path such as
`/{a}/s/s/…/s` is read once. Paths that differ only after a parameter inside one segment, such as
`/files/{name}.v1.{ext}` and `/files/{name}.v2.{ext}`, are each still checked against all the
others, which takes time that grows with the square of their number. With `--enum`, a schema whose
`allOf` has many inline items next to a `oneOf` is generated faster.
