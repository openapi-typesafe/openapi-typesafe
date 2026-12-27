---
"openapi-typesafe-migrate": patch
---

A file test before a run (`[ -x node_modules/.bin/openapi-typescript ] || exit 0`, `[ -f node_modules/openapi-typescript/package.json ]`) is now renamed with the run where the new package has the same file, so the migrated guard checks the file the renamed run needs. A test of a file the new package does not have keeps its name with a step.
