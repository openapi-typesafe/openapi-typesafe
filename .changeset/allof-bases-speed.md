---
"openapi-typesafe": patch
---

Generation with `allOf` diamonds and cycles (each schema an `allOf` of several others) no longer
takes time that grows exponentially with their depth, and a long `allOf` chain under `--enum` no
longer takes time that grows with the square of its length, also where every level of the chain
holds a `oneOf` or `anyOf`.
