---
"openapi-typesafe": patch
---

With `--fix discriminator-values`, a schema that two discriminators map to with different values
gets the values of both (`kind: "cat" | "feline"`), whichever discriminator comes first in the
document, also where the schema declares one of the values itself.
