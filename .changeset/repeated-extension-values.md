---
"openapi-typesafe": patch
---

`$ref`s inside `x-` extensions and examples no longer make a small document take minutes.
openapi-typescript 7.13 read the same objects again for each such `$ref`: 24 schemas that each refer
twice to the next one there took two minutes, and now take milliseconds. A document whose `example`
or `default` values have more than 1,000,000 nodes with every copy, and more than 100 times what the
document stores, fails with `SCHEMA_TOO_DEEP`, as the output would write every copy: one example file
of 187 kB in 150 operations gave 85 MB of types. Put such an example under `examples` of the media
type, which the types leave out.
