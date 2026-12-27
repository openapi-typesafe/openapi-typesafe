---
"openapi-typesafe": patch
---

Reading a long raw type text that a callback returns, with an unclosed string or comment or a long
run of spaces, and reading a long Redocly message about a renamed component no longer take time
that grows with the square of the text's length.
