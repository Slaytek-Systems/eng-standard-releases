Start with [llms.txt](llms.txt) for the agent workflow and [README.md](README.md#quick-start) for installation.
Run `eng scan` in the target repo, then follow the [mechanic skill](skills/eng-mechanic/SKILL.md) before proposing changes.

# eng-standard

This package ships the standard's three domain graphs (`standard/`) and the `eng` CLI that reads them, `scan` and
`catalogue`. This repo is a published snapshot: changes arrive with releases, not through pull requests. Fixtures and
examples are synthetic, with invented names and reserved hosts such as `example.com` and `*.test`.
