---
"openapi-typesafe-migrate": patch
---

Makefile and justfile recipes are read one line at a time, as make and just give each line to
a shell of its own: an unclosed quote in one line (`echo don't`) no longer hides the generator
on the lines after it. Reading a long line of unclosed `${`, `$(` or nested quoted
substitutions, and a Makefile with many `$(eval …)` calls, takes time in step with its length.
