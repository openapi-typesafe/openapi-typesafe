---
"openapi-typesafe-migrate": patch
---

An eval call that eval text makes is read as make reads it: make expands the outer text first,
so `$(eval $$(eval gen: ; npx openapi-typescript …))`, and the same call in a `define`
template, run the generator, and so does a call that eval text writes
(`$(eval X := $(eval gen: ; npx openapi-typescript …))`), which runs while make expands that
text. The tool now renames it there, or names the word in a manual step.
Before, it read none of that text and said nothing, in rc.16 too. A word that eval text starts
with an escaped expansion is named as the Makefile writes it (`$$$$(B)openapi-typescript`), not
as part of it (`$$(B)openapi-typescript`).
