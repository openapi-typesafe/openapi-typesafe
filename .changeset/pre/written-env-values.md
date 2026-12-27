---
"openapi-typesafe-migrate": patch
---

Give a step for a command written as an assignment into a file (`echo "C=npx openapi-typescript
a.yaml -it" >> build.env`): a dotenv report, `source` or an `--env-file` loads it, and a later
step may run it. It was read as printed text before.
