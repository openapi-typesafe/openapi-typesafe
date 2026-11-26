---
"openapi-typesafe-migrate": patch
---

The migration tool reads every text it scans in time that grows linearly with the text, so a
long or unusual line in a project file can no longer stall it: workflow expressions, Windows
program paths, Azure Pipelines file names, continued Makefile lines, Compose `$$` escapes,
GitLab `$[[ ]]` interpolations and include patterns, folded YAML lines and Makefile wildcards
were each matched by a regular expression whose time could grow with the square of the line or
worse. A test now checks every regular expression of the tool. Two results change: a Makefile
target with more than one `%` (`a%b%c`) now matches as GNU make reads it, with only the first
`%` as the pattern, and a wildcard with a reversed range (`[z-a]`) matches nothing instead of
failing.
