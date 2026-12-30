---
"openapi-typesafe-migrate": patch
---

Read the shell text of a Nix file as a script everywhere.

A loop over command names in a phase (`for cli in openapi-typescript …; do`) kept the old name without a word in
the report. It now gets a manual step, as in a shell script or a Dockerfile. The scripts given to
`writeShellScript` and `writeShellScriptBin` are migrated like the phases.
