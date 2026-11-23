---
"openapi-typesafe": patch
---

With `--fix discriminator-values`, a member whose discriminator property also allows `null`
(`nullable: true`, `null` in a `type` list or in the `enum`) keeps the added discriminator
property, so its type no longer admits `null`.
