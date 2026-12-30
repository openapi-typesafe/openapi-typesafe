---
"openapi-typesafe-migrate": patch
---

With `--root` of one package of a workspace, name the `package.json` above it that declares what the package
uses.

The scripts and imports of the package got the new names while `openapi-typescript` stayed in the root
`package.json`, and the report did not say so. It now names that file and asks to run the tool there too. Files
above the folder are read up to the root of the git repository, and never changed.
