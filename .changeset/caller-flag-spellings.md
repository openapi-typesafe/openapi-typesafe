---
"openapi-typesafe-migrate": patch
---

A step about the old flags a caller passes no longer tells to rename `--redoc=r.yaml` to
`--redoc=r.yaml`. Only the exact word of an old flag gets its new name; another spelling
(`--redoc=r.yaml`, `-it=true`) did not act as the flag in openapi-typescript 7, so the step says
what version 7 did with it and gives both ways, as the step at that spelling itself does.
