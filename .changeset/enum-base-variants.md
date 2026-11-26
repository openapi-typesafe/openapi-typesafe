---
"openapi-typesafe": patch
---

With `--enum`, a `const` or enum next to a `oneOf` (or an `anyOf` with the `anyof-properties`
fix) is typed by the members of a variant's enum, for `$ref` and inline variants:
`{ oneOf: [$ref: Pet], properties: { mode: { const: c } } }` now prints `mode?: PetMode.c` instead
of `"c"`, which had no value next to `Pet`. A value takes the form of each variant that admits it:
`kind?: IpKind | IdentityKind` next to `oneOf: [Ip, Identity]`, and `PetMode.a | "a"` where one
variant prints the enum and another a literal. A base that two variants share is read for each of
them, so the order of the variants does not change the type. The union that is an `allOf` item's
whole type (`allOf: [{ oneOf: [A, B] }, …]`, or a `$ref` to such a schema) and a union inside a
variant count as variants too, and a child of a base whose values took its variants' forms takes
those forms (`s?: PetOneOf1S`, not `PetS.b`), and a later `allOf` item's enum takes the member of
a `$ref` variant of an earlier item's union (`(X | …) & X`): each of these was `never` before.
Where a value list
then prints exactly as the union next to it, the type prints once:
`{ allOf: [{ enum: [x] }], oneOf: [{ enum: [x] }] }` is now `RootOneOf0`, not `Root & RootOneOf0`,
which was `never`.
