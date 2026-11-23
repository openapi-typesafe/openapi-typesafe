---
"openapi-typesafe": patch
---

Error messages, their `details` and `cause`, and log lines hide the password and the query of
every URL in them in more cases:

- A URL whose password or path holds a single quote (`http://tok:pa'ss@host/api.yaml`,
  `http://host/it's.yaml?key=…`). The quote ended the URL there, so the rest of the password
  stayed visible whenever the URL was not written exactly as the loader writes it (an uppercase
  host, `/./`, non-ASCII characters, any `$ref`, any redirect).
- URLs that a text joins without a space, such as a YAML or JSON list in a parser's excerpt
  (`['http://h/a','http://tok:…@h2/b']`) or `http://h/a,http://tok:…@h2/b`. The second URL was
  read as part of the first and showed its secrets. The same holds for a URL glued to the text
  before it (`yhttp:host/x?key=…`, `1http:\\host/x?key=…`, `%40http:\\user:pass@host/`).
- A quoted value in a query that holds a URL (`s3://h/x?k='TOKEN.http://h2/y'`).
- A YAML parse error whose code excerpt cuts a long line before the URL's scheme
  (` ... aaaa:pass@host/y`): the excerpt in the error's `cause` hides it too.
- `details` of every error, such as the `text` of `SCHEMA_SOURCE_INVALID` for a string source
  that holds a second URL after a space.

A last check over every such text hides any `scheme://…@` user info and any query after a URL
that is still shown, so a URL written in an unusual way can only show less. A quote, bracket or
brace around a URL is still kept out of it (`['http://h/a?***']`).
