---
"openapi-typesafe": patch
---

With `--enum`, a `const` or enum next to a `oneOf` (or an `anyOf` with the `anyof-properties`
fix) is typed by the members of a variant's enum, for `$ref` and inline variants:
`{ oneOf: [$ref: Pet], properties: { mode: { const: c } } }` now prints `mode?: PetMode.c` instead
of `"c"`, which had no value next to `Pet`. A value takes the form of each variant that admits it:
`kind?: IpKind | IdentityKind` next to `oneOf: [Ip, Identity]`, and `PetMode.a | "a"` where one
variant prints the enum and another a literal. A base that two variants share is read for each of
them, so the order of the variants does not change the type.
