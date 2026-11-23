---
"openapi-typesafe": patch
---

Generation with `allOf` diamonds and cycles (each schema an `allOf` of several others) no longer
takes time that grows exponentially with their depth; each schema is read once per place.
