---
"openapi-typesafe": patch
---

Security:

- Names and URLs from the document are escaped where they reach code, so a document cannot add code
  to the generated file.
- Error messages, their `details` and `cause`, and log lines hide the user info and the query of
  every URL (`https://***@host/api.yaml?***`), including the line for a written file. Where it is
  not clear where a URL ends, more is hidden, not less.
- Control characters from the document or a file name (a line break, an escape sequence) are shown
  as escapes in messages, so they cannot forge CI commands or erase lines.
