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

A last check over every such text hides, in each word, the text from a `:/` or `:\` to the last
`@`, and any query after a URL, that is still shown, so a URL written in an unusual way can only
show less.

Where text only looks like a URL with a secret, it is hidden too:

- An `@` after a `:/` or `:\` in one word: `D:\team@x\a.yaml` shows `D:\***@x\a.yaml`,
  `node:/internal@x` shows `node:/***@x`, `urn:x:/a@b` shows `urn:x:/***@b`, `Expected a:/b@c`
  shows `Expected a:/***@c`, and a path with an `@` hides from the host to it
  (`https://api.example/users/@me` shows `https://***@me`).
- Text glued after a quote: `'http://h/a'by@me` shows `'http://***@me`.
- Lists written without spaces: a later URL with a password hides the URLs before it, and a
  hidden query hides the hosts and paths after it (`'http://h/a?k=1','http://h2/b'` shows
  `'http://h/a?***'`). With a space after each comma, every URL shows, less its secrets.

A quote, bracket or brace around a URL is still kept out of it (`['http://h/a?***']`).
