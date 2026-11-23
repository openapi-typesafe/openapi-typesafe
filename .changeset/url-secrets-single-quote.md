---
"openapi-typesafe": patch
---

A URL whose password or path holds a single quote (`http://tok:pa'ss@host/api.yaml`,
`http://host/it's.yaml?key=…`) no longer shows its password or query in error messages, their
`cause` and log lines. The quote ended the URL there, so the rest of the password stayed visible
whenever the URL was not written exactly as the loader writes it (an uppercase host, `/./`,
non-ASCII characters, any `$ref`, any redirect). A quote around a URL is still kept out of it. A
string source that is only a YAML string, such as a URL with a space in it, now shows that URL
with its user info and query hidden too.
