---
"openapi-typesafe": patch
---

A backslash in a path separates folders on macOS and Linux too, as in openapi-typescript 7.13: a
`redocly.yaml` written on Windows (`root: .\specs\api.yaml`, `output: .\gen\api.ts`) reads and writes
the same files in a Linux CI job. The rule is the same for the schema argument, `root`, `output`,
`--redocly` and `--local-ref-root`. Earlier release candidates took the backslash for a part of the
file name. A file whose name has a backslash can be written as `file:a%5Cb.yaml`.
