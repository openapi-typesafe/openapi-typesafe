---
"openapi-typesafe": patch
---

Error messages, their `details` and `cause`, and log lines now hide the password and the query of
any URL in them, however it is written or joined to other text. In text, a URL ends at a space, a
double quote or an angle bracket, which a URL always encodes. Before, they stayed visible in these
cases:

- A URL whose password or path holds a single quote (`http://tok:pa'ss@host/api.yaml`,
  `http://host/it's.yaml?key=…`). The quote ended the URL there, so the rest of the password
  stayed visible whenever the URL was not written exactly as the loader writes it (an uppercase
  host, `/./`, non-ASCII characters, any `$ref`, any redirect).
- URLs that a text joins without a space, such as a YAML or JSON list in a parser's excerpt
  (`['http://h/a','http://tok:…@h2/b']`) or `http://h/a,http://tok:…@h2/b`. The second URL was
  read as part of the first and showed its secrets. The same holds for a URL glued to the text
  before it (`yhttp:host/x?key=…`, `1http:\\host/x?key=…`, `%40http:\\user:pass@host/`).
- A password that holds `/` or `:/`, and a query that holds a quote, a comma or a URL
  (`s3://h/x?k='TOKEN.http://h2/y'`, `s3://h/x?k=a','http://h2/y`).
- A YAML parse error whose code excerpt cuts a long line before the URL's scheme
  (` ... aaaa:pass@host/y`): the excerpt in the error's `cause` hides it too.
- `details` of every error, such as the `text` of `SCHEMA_SOURCE_INVALID` for a string source
  that holds a second URL after a space.

A URL with no secret shows as it is, however many `@` its path holds
(`https://unpkg.com/@scope/pkg@1.0.0/openapi.yaml`), and so does a Windows or POSIX path
(`C:\Users\me\node_modules\@scope\x.yaml`, also with backslashes escaped as in JSON,
`C:\\Users\\me\\@scope\\x.yaml`). A last check over every such text hides any user info and any
query after a URL that is still shown, so a URL written in an unusual way can only show less.

One letter before `//` is now a URL scheme, as a longer scheme is, so `C://specs/a.yaml`, a drive
with a doubled slash, is no longer read as a Windows path. Every location written `c://…`,
`C://…` or `c:///…` is refused as a URL, with its secrets hidden and a hint to write a Windows
path as `C:/specs/a.yaml` or `file:///C:/specs/a.yaml`:

- the schema argument, a `root` in `redocly.yaml` and a string source of `openapiTS()`
  (`SCHEMA_SOURCE_INVALID`), and a `$ref` (`SCHEMA_REF_FORBIDDEN`);
- `-o` and an API's `output` (`CLI_OUTPUT_INVALID`);
- `--local-ref-root` and `--redocly` (`CLI_FLAG_INVALID`), and an API's `localRefRoot`
  (`CLI_CONFIG_INVALID`);
- the `cwd` and `localRefRoot` options of `openapiTS()` (`OPTION_INVALID`).

`--redocly` with a URL that names no local file (`https://…`, `c://…`) now fails with
`CLI_FLAG_INVALID` and says it is a URL; before, it failed with `CLI_CONFIG_NOT_FOUND`. A location
flag whose URL does not parse (`http://[::1/x`) now fails with `CLI_LOCATION_INVALID`, names the
flag and hides the secrets, as the schema argument does:

- `--redocly` (before: `CLI_CONFIG_NOT_FOUND`);
- `--local-ref-root` (before: `CLI_FLAG_INVALID`) and an API's `localRefRoot` (before:
  `CLI_CONFIG_INVALID`);
- `-o` and an API's `output` (before: `CLI_OUTPUT_INVALID`).

A one-letter URL that does not parse (`C://u:pass@[::1/x`) now fails every location of the CLI
with `CLI_LOCATION_INVALID` (exit code 2), the drive hint and the user info hidden. Before:

- the schema argument and an API's `root` failed with `SCHEMA_LOAD_FAILED` (exit code 3) and
  showed `u:pass` in the file error;
- stdin failed with `SCHEMA_SOURCE_INVALID` (exit code 3), the user info hidden;
- `-o`, `--local-ref-root`, an API's `output` and an API's `localRefRoot` were read as paths
  (exit code 0);
- `--redocly` failed with `CLI_CONFIG_NOT_FOUND`.

A `$ref` written so now fails with `SCHEMA_REF_FORBIDDEN` (exit code 3) and the hint; before, it
failed with `SCHEMA_INVALID` and showed `u:pass` in the file error. In `openapiTS()`, such a
string, stream or `Buffer` source still fails with `SCHEMA_SOURCE_INVALID`, but `details.reason`
is now `"url"` instead of `"path"`, the message gives the hint, and `details.text` hides the user
info, which it showed before. Such a `cwd` or `localRefRoot` option, which was read as a path
before, now fails with `OPTION_INVALID` and the hint.

A URL that parses but names no fit location still fails with the flag's own code. A refused schema
URL shows as it was written, its scheme in the case the user wrote it (`S3://…`), as a refused
`$ref` does.

Where free text can not tell what a URL holds, more is hidden than the secrets:

- A user info that the URL parser can not read is hidden up to the last `@` before the query
  (`http://tok:pa/ss@h/x@y` shows `http://***@y`, `node:/internal@x` shows `node:/***@x`,
  `user@host:/path/@x` shows `user@host:/***@x`, `c://u@h/a@b` shows `c://***@b`).
- A query after a Windows path is hidden as the query of a URL (`C:/specs/a.yaml?k=1` shows
  `C:/specs/a.yaml?***`).
- Text joined to a query without a space is hidden with it, since a query may hold a comma, a
  quote or a URL (`'http://h/a?k=1','http://h2/b'` shows `'http://h/a?***'`). With a space after
  each comma, every URL shows, less its secrets.

A quote, bracket or brace around a URL is still kept out of it (`['http://h/a?***']`).
