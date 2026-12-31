---
"openapi-typesafe": patch
---

`redocly.yaml` fixes:

- Problems listed in `.redocly.lint-ignore.yaml` are skipped, as `redocly lint` skips them, also in
  remote documents (upstream [#2189](https://github.com/openapi-ts/openapi-typescript/issues/2189)).
- An API that fails (a missing file, no `root`) no longer stops the other APIs, and its errors and
  warnings start with `API <name>:`.
- The APIs are generated one after another instead of all at once: a config with several large APIs
  takes the memory of its largest one.
