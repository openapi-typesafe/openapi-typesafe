---
"openapi-typesafe": patch
---

Documents and input that ended in a crash, a stack trace or a hang:

- These now work: names with `%` (a property `50%`; upstream
  [#2251](https://github.com/openapi-ts/openapi-typescript/issues/2251),
  [#2828](https://github.com/openapi-ts/openapi-typescript/issues/2828)) or `#/`, a discriminator
  `mapping` that names a schema (`cat: Cat`), a `summary` that is no text (upstream
  [#2349](https://github.com/openapi-ts/openapi-typescript/issues/2349)), and a `required` that is
  `true`, a number or an object, which is ignored.
- These now fail with a clear error and a code: an empty or `null` document, a file path passed as a
  string source, a failing stream, a `file:` URL with no local path, a URL of another scheme
  (`s3://…`), a `postTransform` result that is no TypeScript node, a broken `redocly.yaml`, no input on a
  terminal (upstream [#1905](https://github.com/openapi-ts/openapi-typescript/issues/1905)), and an
  unreachable remote schema (with the network reason).
