---
"openapi-typesafe-migrate": patch
---

Keep a script or a value with the old name wherever a caller or a reader keeps an old flag with
it: a script called through `npm --prefix`, `pnpm --filter`, `turbo run`, a glob of `run-p`, or
from another workspace package (`npm -w`, `pnpm -r`), and a default of a parameter expansion
(`${G:=openapi-typescript}`) whose reader keeps `-it`. Before, the script or value was renamed
alone and the new generator got the old flag.
