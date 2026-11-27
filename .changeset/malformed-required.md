---
"openapi-typesafe": patch
---

A schema whose `required` is not a list of texts is generated as if it had no `required`, as other
keywords with a wrong value are. A text such as `required: "id"` no longer makes a property
required because its name is part of the text (`i`, `d`, `id`), and `true`, a number or an object
no longer stops the run with a `TypeError`.
