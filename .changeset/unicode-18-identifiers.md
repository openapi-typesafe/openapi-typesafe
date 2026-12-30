---
"openapi-typesafe": patch
---

`--root-types` names leave out the letters that Unicode 18 added, on Node.js versions that know them
(24.24, 26.15): TypeScript 6 and earlier cannot parse them. They become `_`, as other characters
that a type name cannot have.
