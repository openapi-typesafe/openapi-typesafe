---
"openapi-typesafe": patch
---

A schema whose `required` is not a list (a text, `true`, a number, an object or `null`) is
generated as if it had no `required`. A text such as `required: "id"` no longer makes a property
required because its name is part of the text (`i`, `d`, `id`), and `true`, a number or an object
no longer stops the run with a `TypeError`. In a list, the entries that are not texts are skipped
and the others still count, so `required: ["id", 5]` makes `id` required.
