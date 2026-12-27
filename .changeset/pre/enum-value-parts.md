---
"openapi-typesafe": patch
---

With `--enum`, a schema that has both an `allOf` and an `enum` or `const` next to another `allOf`
part is read by its own values, as it is printed: a `const` beside it gets the members of its
enum, not of the enum inside its `allOf`, which left the property `never`. With `--enum --fix
discriminator-values`, a member whose discriminator property also allows `null` is typed by the
owner's enum members (`PetType.cat | null`) instead of `never`.
