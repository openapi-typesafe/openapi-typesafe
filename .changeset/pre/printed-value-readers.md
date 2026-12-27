---
"openapi-typesafe-migrate": patch
---

Rename an exported value (a Dockerfile `ENV`, a justfile `export`, a YAML `env:`) whose only
reader in another file is a script that prints it with `echo` or `printf`; such a script runs
nothing with the value, so it no longer keeps the value with a manual step.
