---
"openapi-typesafe-migrate": patch
---

A binary path in the command line of `sh -c "…"` or `bash -c '…'` no longer gives the same
manual step twice: `sh -c "$(BIN)/openapi-typescript"` gave two steps in 1.0.0-rc.16 and gives
one now. Every kind of file now keeps a step of one kind, place and text once. A quoted command
line is read once, as one command line, so a name in it gets no extra step either:
`sh -c openapi-typescript` lost its second step.
