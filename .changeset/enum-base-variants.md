---
"openapi-typesafe": patch
---

With `--enum`, a `const` or enum next to a `oneOf` of `$ref`s (or an `anyOf` with the
`anyof-properties` fix) is typed by the members of a variant's enum:
`{ oneOf: [$ref: Pet], properties: { mode: { const: c } } }` now prints `mode?: PetMode.c` instead
of `"c"`, which had no value next to `Pet`. Where the variants print the value in different forms,
it gets both (`PetMode.a | "a"`).
