---
"openapi-typesafe": patch
---

`--enum-values` with `--path-params-as-types` compiles when the URL of one path matches the template of
another (`/pets/{kind}/toys` and `/pets/{id}`) and only one of them has a method: the values array is
typed by its values (`ReadonlyArray<"cat" | "dog">`), since TypeScript reads both paths as `never`
there. Enums that differ between two such paths no longer give a false `ENUM_VALUES_EXCLUDED`
warning.
