---
"openapi-typesafe": patch
---

An `openapi` field without quotes (`openapi: 3.1`, which YAML reads as a number) and versions such as
`"3"` or `"3.5.0"` fail with `SCHEMA_VERSION_UNSUPPORTED` and exit code `3`, in the Node API too. The
message for a number says to write the full version in quotes. Before, and in openapi-typescript 7.13,
they ended with a stack trace.
