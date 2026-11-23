---
"openapi-typesafe-migrate": patch
---

A large Makefile no longer runs out of memory: 30,000 assignments, or 150 included files of 200
lines each, are read in about a second. Before, the memory grew with the square of the file and
the run crashed at a few gigabytes.
