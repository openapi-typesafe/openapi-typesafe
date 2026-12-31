---
"openapi-typesafe": patch
---

`--exclude-deprecated` output compiles when an `allOf` schema lists a deprecated property of its base
in `required`: `WithRequired` no longer names a property that the base's type leaves out. In
openapi-typescript 7.13 it did (`Type '"legacyId"' does not satisfy the constraint`). Where that
compiled, since the base has an index signature or no other property, the type no longer requires the
excluded property.
