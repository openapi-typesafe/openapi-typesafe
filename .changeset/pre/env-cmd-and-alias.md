---
"openapi-typesafe-migrate": patch
---

Rename the generator that `env-cmd` runs, and the generator in an alias that the same script
uses. Both were kept with a manual step; the alias step also called the alias an environment
value.
