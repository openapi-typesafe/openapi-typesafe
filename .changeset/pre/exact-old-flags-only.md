---
"openapi-typesafe-migrate": patch
---

Rename an old flag only when it is the exact word that openapi-typescript 7 acted on (`-it`,
`--immutable-types`, `--support-array-length`, `--redoc`, `-ap`). Version 7 ignored other
spellings (`--immutableTypes`, `--immutable-types=true`, `--redoc=r.yaml`, `--no-` forms) and
read `-it=true` as `-t`, so a rename would have turned on an option that did nothing. Each such
spelling now gets a manual step that says so.
