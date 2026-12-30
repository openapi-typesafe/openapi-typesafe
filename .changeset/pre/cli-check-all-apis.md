---
"openapi-typesafe": patch
---

CLI fixes:

- `--check` with several APIs in `redocly.yaml` checks every API; it stopped at the first one that
  was up to date. It names the stale file, and CRLF line ends no longer make a file stale.
- A kebab-case boolean flag before the schema path no longer takes the path as its value (upstream
  [#2523](https://github.com/openapi-ts/openapi-typescript/issues/2523),
  [#1651](https://github.com/openapi-ts/openapi-typescript/issues/1651),
  [#2764](https://github.com/openapi-ts/openapi-typescript/issues/2764),
  [#2694](https://github.com/openapi-ts/openapi-typescript/issues/2694)), and neither does an
  unknown flag.
- A `#`, `?`, `%` or `:` in a CLI or `redocly.yaml` path is part of the file name, `C:\` is a path,
  and a file name may look like a number (`1.10`) or hold a `*`.
- `--redocly` and `--output` given twice take the last value, and `--redocly` accepts a `file:` URL.
- Without `--output`, warnings go to stderr instead of being dropped, and debug lines
  (`DEBUG=openapi-ts:*`) go to stderr instead of stdout, where they ended up in the types.
- Types piped to a reader that stops early (`openapi-typesafe api.yaml | head`) no longer crash the
  CLI with `EPIPE`.
- Colors on stderr depend on stderr, not on stdout, so a log file gets no escape sequences.
- `--rootTypes` and `--root-types=true` no longer print that `--root-types` is missing, the `-it`
  error names `--immutable`, and `--help` lists `--generate-path-params`.
