---
name: mui-ci-logs
description: Fetch the logs of a pull request's failing CI checks (GitHub Actions, CircleCI, Netlify) into a folder, with an index of every failing, cancelled, and pending check. Use when a pull request's checks fail and you need the errors before deciding what to fix.
---

# CI logs

Run, with the skill's folder as `$SKILL_DIR`:

```bash
node "$SKILL_DIR/scripts/ci-logs.mjs" --repo mui/material-ui --pr 123 --out /tmp/ci-logs-123
```

It reads the checks on the pull request's head commit and writes:

- `index.json`: every failing, cancelled, and pending check, with its `provider`, `state`, link, description, and the path of its log, or the `error` that kept the log from being fetched.
- `logs/<check>.log`: the last 400 lines (`--tail-lines`) of each failing or cancelled check that has a log: a GitHub Actions job's log, the output of a CircleCI job's failed steps, or a Netlify deploy's build log.

Read `index.json` first. A check without a log, such as Argos, has its state in the description: Argos reports changed screenshots waiting for a person's review, not an error. A pending check hasn't finished, so the list is partial until it does.

GitHub access comes from `GH_TOKEN`, `GITHUB_TOKEN`, or `gh auth token`. Public CircleCI projects need no token; set `CIRCLECI_TOKEN` to a read-only CircleCI token for a private one.

The script has no dependencies, so it runs with plain Node.js 22 or later, without installing anything. Agentic workflows import its `collectCiLogs()` from a checkout of this folder.
