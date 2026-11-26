---
"openapi-typesafe-migrate": patch
---

Two checks no longer slow down on long lines. Reading a GitHub Actions expression with many
blanks before a `[`, and telling whether a program name is a Windows path, each took time that
grew with the square of the line length; both now take time that grows with the line.
