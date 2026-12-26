---
"openapi-typesafe-migrate": patch
---

A run or install of the generator is now kept, with a step, when a test in the same function or script names openapi-typescript in a way the tool cannot rename (`grep -q openapi-typescript deps.txt && npx openapi-typescript …`, `has openapi-typescript || npm i -g openapi-typescript`). Before, the run was renamed while the test still looked for the old package, so the migrated script could skip the run or install the old package again.
