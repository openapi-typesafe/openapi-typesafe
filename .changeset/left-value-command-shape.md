---
"openapi-typesafe-migrate": patch
---

Give a manual step at a Makefile or Dockerfile value that still runs the old generator in
command shape (`SETUP = echo '…npx openapi-typescript a.yaml`) when no reader renamed it or gave
it a step; such a value was counted as plain data before and left without a word.
