---
"openapi-typesafe": patch
---

With `--path-params-as-types`, a document whose path templates overlap, such as `/{a}/z` and
`/{b}/z`, and that has many `$ref`s into its paths is generated faster. Each `$ref` read every
path once for each other path, so the time grew with the cube of the number of paths; it now grows
in step with them.
