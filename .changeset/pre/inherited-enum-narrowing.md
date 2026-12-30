---
"openapi-typesafe": patch
---

Enum types that were wrong or accepted nothing (new enum names are under Major Changes):

- `--enum`: a schema that narrows an enum it inherits through `allOf`, or a `const` or enum next to
  a `oneOf` whose variants have that enum, is typed by the inherited enum's members
  (`mode?: PetMode.a`). It was an intersection of two enums, which is `never`.
- `--enum`: a property and an inline `allOf` item of one schema share one enum with the values of
  both, also in array items and nested properties, and each is typed by its own values.
- `--enum-values`: the array of a tuple element, of an `anyOf`/`oneOf` member, or of
  `additionalProperties` next to `properties` is typed by its own values
  (`ReadonlyArray<"x" | "y">`). It was typed by the whole tuple, union or index signature, so it
  accepted values of the others.
