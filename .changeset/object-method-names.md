---
"openapi-typesafe": patch
---

A key named like a member every JavaScript object has (`constructor`, `toString`, `valueOf`,
`hasOwnProperty`, `__proto__`) works like any other key, as a property, a pattern, a `$defs` entry, a
header or a component. openapi-typescript 7.13 failed with a `TypeError` for `valueOf` and most of the
others, and ran out of memory when a schema referred to itself under `constructor` or `toString`.

This changes the output where a property named `constructor`, `toString` or `__proto__` is a `$ref`:
it is now the reference (`constructor?: components["schemas"]["Maker"]`) and no longer a copy of the
schema. The type is the same. With `--enum` the extra enum of that copy is gone: import the enum of the
schema the `$ref` names.

Inside an `x-` extension, an example or a keyword that OpenAPI does not define, some of these keys
still cannot be read, depending on their value (`valueOf` with any value, `constructor` with some
objects that have a `name`). 7.13 failed there with a `TypeError`; the error is now `SCHEMA_KEY_UNSUPPORTED` and
names each key.
