---
"openapi-typesafe": patch
---

Node API fixes:

- `silent: true` also hides the problem lines of a document that fails to load, such as
  `Can't resolve $ref`; the rejected `SCHEMA_INVALID` error lists them in `details.problems`.
- `cwd` can be the text of a URL (`"file:///app/specs/"`), and a source text that is only a relative
  `file:` URL (`file:api.yaml`, also on stdin) loads that file from `cwd`.
- `StringSubtype` has `minLength`, `maxLength` and `pattern`.
