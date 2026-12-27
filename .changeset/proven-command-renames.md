---
"openapi-typesafe-migrate": patch
---

A command is renamed only when every word after the generator is proven: a known option, its
value, the spec, or plain literal text (paths, URLs, words such as `true`). Any other word (a
template placeholder such as `%F%`, `@FLAGS@` or `{% if %}`, or an open word after the spec)
keeps the old name with a manual step, so an old flag can no longer reach the new generator
unseen.
