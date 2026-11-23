---
"openapi-typesafe-migrate": patch
---

A Dockerfile `ONBUILD` trigger is read as the instruction it holds: `ONBUILD RUN npx
openapi-typescript api.yaml -it` and its exec form are renamed, and a command line in one
exec-form item is reported, as in a plain `RUN`. An `ONBUILD CMD` and an `ONBUILD ENTRYPOINT`
are paired as an image built from the stage sees them: after `ENTRYPOINT ["openapi-typescript"]`,
the old flags of `ONBUILD CMD ["api.yaml", "-it"]` are renamed, and a triggered entrypoint drops
the command the image would inherit. Before, the trigger was left unchanged.
