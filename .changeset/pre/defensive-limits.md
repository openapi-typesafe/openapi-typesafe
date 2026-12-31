---
"openapi-typesafe": minor
---

Limits for documents you did not write:

- New `--local-ref-root <dir>` and `--remote-ref-hosts <hosts>` options (`localRefRoot`,
  `remoteRefHosts`) limit where `$ref`s load from. A refused `$ref` fails with
  `SCHEMA_REF_FORBIDDEN`. The input document and its redirects are never limited.
- A remote document may take 60 seconds and 128 MiB after decompression; one schema may load 10,000
  remote documents, 256 MiB and 8,000,000 parsed nodes together. The largest real document we know
  is 71 MiB.
- Nesting that is too deep (`SCHEMA_TOO_DEEP`), `$ref` cycles with no schema between
  (`SCHEMA_REF_INVALID`), a key such as `valueOf` inside an `x-` extension or an example, where the
  schema loader cannot read its value (`SCHEMA_KEY_UNSUPPORTED`), and YAML alias bombs
  (`SCHEMA_PARSE_FAILED`) fail with these typed errors instead of a crash or a hang.
- `@redocly/openapi-core` is 1.34.25 or newer, whose `js-yaml` shortens a long list used as a mapping
  key. In older versions a YAML file of 1 MB can use up the memory of the process
  ([GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j)).
