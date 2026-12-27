---
"openapi-typesafe-migrate": patch
---

Makefiles are read by the same shell reader as scripts and recipes in all their parts: the
value of a variable with the lines `+=` adds to it, the command of `$(shell …)`, the text of
`$(if …)` and `$(foreach …)`, and the arguments a sub-make adds. A word made from parts on
several lines gets a manual step instead of an edit. A chain of thousands of included Makefiles
no longer crashes the tool, and a large Makefile is read in time in step with its size.
