---
"openapi-typesafe": patch
---

With `--enum`, a `const` or enum next to an inherited enum is typed by that enum's members only
where the base is really printed as that enum. Where `--exclude-deprecated` drops the base's
property, or a `transform`, `postTransform` or `transformProperty` callback replaces the base's
type, the value keeps its own form (`legacy?: "b"`) instead of a member that made the property
`never`.
