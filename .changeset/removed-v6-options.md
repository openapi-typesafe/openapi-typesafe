---
"openapi-typesafe-migrate": patch
---

Give a step at a run of the generator that passes an option of openapi-typescript 6 with no new
name (`--auth`, `--header`/`-h`, `--headers-object`/`-x`, `--http-method`/`-m`). The step names
the option and what replaces it: the request headers of a remote schema in redocly.yaml
(`resolve.http.headers`), or nothing for the HTTP method.
