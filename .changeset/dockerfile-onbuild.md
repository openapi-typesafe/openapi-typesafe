---
"openapi-typesafe-migrate": patch
---

A Dockerfile `ONBUILD` trigger is read as the instruction it holds: `ONBUILD RUN npx
openapi-typescript api.yaml -it` and its exec form are renamed, and a command line in one
exec-form item is reported, as in a plain `RUN`. Before, the trigger was left unchanged.
