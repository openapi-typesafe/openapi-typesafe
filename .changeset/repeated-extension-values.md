---
"openapi-typesafe": patch
---

`$ref`s inside `x-` extensions and examples no longer make a small document take minutes.
openapi-typescript 7.13 read the same objects again for each such `$ref`: 24 schemas that each refer
twice to the next one there took two minutes, and a schema that refers to itself ran out of memory.
The first now takes milliseconds. The second, and a document whose examples or defaults repeat the
same objects at more than 1,000,000 places, fail with `SCHEMA_TOO_DEEP`.
