---
"openapi-typesafe-migrate": patch
---

A Makefile line with many `$(eval …)` calls is read in time in step with its length. Reading
the text of each call searched for the end of its line past the call, so such a line took time
that grew with the square of its length.
