---
"openapi-typesafe": patch
---

With `--enum`, the `ENUM_VALUES_NOT_INHERITED` warning also names `null` when a nullable `const` or
enum sits next to a base that does not admit `null`, and the type leaves `null` out, as it does
for the other values the base does not list.
