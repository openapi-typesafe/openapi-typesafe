---
"openapi-typesafe": patch
---

With `--enum --dedupe-enums`, a value next to a `oneOf` whose variants share one enum prints that
enum once: `type: UserType`, not `type: UserType | UserType`. The type is the same.
