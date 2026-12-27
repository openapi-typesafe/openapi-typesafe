---
"openapi-typesafe-migrate": patch
---

When a caller passes an old flag such as `-it` that the tool cannot rename where it is written
(`npm run gen -- -it $X`, `bash gen.sh -it`, `$(call run,-it)`, `docker run gen a.yaml -it`), the
script, package script, make variable or image it runs now keeps `openapi-typescript`, so the new
generator never gets the old flag. The step at the kept name names the caller, and the step at the
caller names where the name was kept, so both are renamed together by hand.
