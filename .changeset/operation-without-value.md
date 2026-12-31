---
"openapi-typesafe": patch
---

An operation without a value (`get:` with nothing after it) is read as absent, `get?: never`, in the
CLI and in the Node API, also behind a `$ref` to another file and with `--make-paths-enum`. It failed
with a `TypeError`; in openapi-typescript 7.13 the CLI gave these types and the Node API failed.
