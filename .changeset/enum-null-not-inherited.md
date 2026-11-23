---
"openapi-typesafe": patch
---

With `--enum`, the `ENUM_VALUES_NOT_INHERITED` warning also names `null` when a nullable `const` or
enum sits next to a base that does not admit `null`. The printed type stays as it was
(`PetMode.a | null`). A base that does admit `null` gives no warning about it: also an OpenAPI 3.0
`nullable: true` next to an `allOf`, `oneOf` or `anyOf`.
