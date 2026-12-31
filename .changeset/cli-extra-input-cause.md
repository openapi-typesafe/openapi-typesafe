---
"openapi-typesafe": patch
---

`CLI_INPUT_EXTRA` names the unknown flag when the extra schema argument stands right after one:
`--prettier-config x api.yaml` says that `--prettier-config` is unknown and takes no value, so `x`
counts as a schema argument. openapi-typescript 7.13 took `x` as the value of the unknown flag.
