---
"openapi-typesafe-migrate": patch
---

A Makefile with an `$(eval …)` call and many `include $(DIR)/…` lines is read quickly again: 2,000
includes took about 20 seconds and now take under a second.
