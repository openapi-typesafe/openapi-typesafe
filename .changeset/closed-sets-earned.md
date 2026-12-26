---
"openapi-typesafe-migrate": patch
---

Treat a set of callers, writers or readers as closed only where the tool read every part of
it. A script called through `xargs`, `parallel` or `find -exec … +`, a just recipe that gets
its arguments from the call, a variable written under a computed name (`declare "$N=-it"`), a
value exported by a justfile, a Dockerfile or a YAML `env:` that another file reads, and a path
to the generator's program in a spawn's arguments now keep their old name with a step, or are
renamed with one, instead of being renamed without one.
