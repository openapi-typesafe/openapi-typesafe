---
"openapi-typesafe-migrate": patch
---

A file that `-include` or `sinclude` names and that is not on disk now adds nothing, as in make.
A Makefile with `-include .env` and `DC := docker compose` no longer gets a manual step for
`$(DC) exec -it`, and a large Makefile that names no old package is no longer read. A file that
is on disk but not in the project list (an ignored `.env`), one that a rule can make, and a
missing file under a plain `include` may still set any variable, so the flags after a variable
that it may set are still reported.
