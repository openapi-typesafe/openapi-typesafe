---
"openapi-typesafe-migrate": patch
---

The generator is renamed where another kind of file starts it, not only reported.

- TOML tasks (mise, pixi, poe): the text of `run`, `cmd` and `shell` is read as the shell text it is.
- `npx --prefix web openapi-typescript` and `npm --prefix web exec -- openapi-typescript` are renamed.
