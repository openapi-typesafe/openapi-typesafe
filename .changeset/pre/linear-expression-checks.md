---
"openapi-typesafe-migrate": patch
---

The migration tool scans each text it reads in time that grows linearly with the text, so a
long or unusual line in a project file can no longer stall it: workflow expressions, Windows
program paths, Azure Pipelines file names, continued Makefile lines, Compose `$$` escapes,
GitLab `$[[ ]]` interpolations, folded YAML lines and the targets of Makefile rules were each
matched by a regular expression whose time could grow with the square of the line or worse.
Matching a wildcard (a Makefile `include mk/*.mk`, a GitLab include pattern) takes time that
grows with the length of the name times the length of the pattern, never more. A test now
checks every regular expression of the tool. Results that change: a Makefile target with more
than one `%` (`a%b%c`) matches as GNU make reads it, with only the first unquoted `%` as the
pattern; that `%` needs a stem of one character or more (`gen%:` sets nothing for `gen`, and
`%.env` cannot make `.env`); `\%` in a target is a plain `%`; and a wildcard with a reversed
range (`[z-a]`) matches nothing instead of failing.
