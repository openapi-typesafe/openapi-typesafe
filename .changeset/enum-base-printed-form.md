---
"openapi-typesafe": patch
---

With `--enum`, a `const` or enum next to an inherited enum is typed by that enum's members only
where the base is really printed as that enum. Where `--exclude-deprecated` drops the base's
property, the value keeps its own form (`legacy?: "b"`). After a `transform`, `postTransform` or
`transformProperty` callback, the base as finally printed decides: a base that still prints the
enum (wrapped in `Readonly<…>`, or with `| null` added) keeps the member, one that prints literals
gives literals, and one the generator cannot read gives both (`PetMode.a | "a"`). This also holds
for places in record values, pattern properties, arrays and operations, for a base that is an
array's `items` or a `$defs` entry, and next to the variants of a union. Before, such places could
become `never`. A legacy `postTransform` that hands back the node it was given now keeps the
narrowed member (`PetMode.a`) instead of the whole enum (`PetMode`). A callback that hands back a
copy of the type (`{ ...type }`, `structuredClone`, JSON, or a new TypeScript node), also inside a
new union, is read by the enum it names: where the final types do not print that enum, the value
takes its literals.
