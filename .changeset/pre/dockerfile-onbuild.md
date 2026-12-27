---
"openapi-typesafe-migrate": patch
---

A Dockerfile `ONBUILD` trigger is read as the instruction it holds: `ONBUILD RUN npx
openapi-typescript api.yaml -it` and its exec form are renamed, and a command line in one
exec-form item is reported, as in a plain `RUN`. An `ONBUILD CMD` and an `ONBUILD ENTRYPOINT`
are paired as BuildKit builds an image from the stage: after
`ENTRYPOINT ["openapi-typescript"]`, the old flags of `ONBUILD CMD ["api.yaml", "-it"]` are
renamed, also when an `ONBUILD ENTRYPOINT` or the child stage's own `ENTRYPOINT` comes after
the triggered command; an entrypoint set there drops only the command inherited from the stage.
Before, the trigger was left unchanged. Keywords in lower or mixed case (`onbuild run`,
`entrypoint ["npx", "openapi-typescript"]`, `Cmd [...]`) are now read as BuildKit reads them.
