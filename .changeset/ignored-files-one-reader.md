---
"openapi-typesafe-migrate": patch
---

An ignored file that a Makefile includes (an ignored `.env` or `local.mk`) is now read as a listed
Makefile is, with the same word rules. It names an old package where the listed reader would rename
a name or report one, and the manual step shows that word. A condition, a prerequisite or a shell
comment in such a file no longer counts as a mention, since make and the shell run nothing there.
A program word with a brace list (`{openapi-typescript,x}`) is now read per alternative in every
file kind, as bash expands it. A YAML file with a deep chain of aliases that each add a command is
read in linear time.
