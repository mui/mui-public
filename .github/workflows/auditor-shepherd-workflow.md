---
description: Mark the auditor pull requests of the calling repository ready once their checks pass, and fix one whose checks fail.
# Reusable only; setup is in the README's "Agentic workflows" section.
on:
  workflow_call:
    inputs:
      max_attempts:
        description: Fix attempts per pull request before it's left to a person.
        type: number
        default: 3
      check_timeout_minutes:
        description: Minutes after its last commit before a required check that never reported counts as failing.
        type: number
        default: 120
  # Hours without an open auditor pull request stop at this search.
  skip-if-no-match: 'is:pr is:open author:app/code-infra-auditor'
# One run at a time per repository, so two runs never work on the same pull request.
concurrency:
  group: auditor-shepherd-${{ github.repository }}
  cancel-in-progress: false
permissions:
  contents: read
  # The pull request's diff.
  pull-requests: read
  # The agent's default GitHub toolset.
  issues: read
  # Mints the GitHub OIDC token exchanged for a Claude token (engine.auth below).
  id-token: write
engine:
  id: claude
  # Keyless Workload Identity Federation with the calling repository's variables, the same ones the
  # Claude review and triage workflows use.
  auth:
    type: github-oidc
    provider: anthropic
    audience: https://api.anthropic.com
    federation-rule-id: ${{ vars.ANTHROPIC_FEDERATION_RULE_ID }}
    organization-id: ${{ vars.ANTHROPIC_ORGANIZATION_ID }}
    service-account-id: ${{ vars.ANTHROPIC_SERVICE_ACCOUNT_ID }}
    workspace-id: ${{ vars.ANTHROPIC_WORKSPACE_ID }}
model: claude-opus-5-5
# Reproducing a failure means installing and running the repository's checks.
timeout-minutes: 60
# Compile the prompt into the lock file: when another repository calls this workflow, its checkout
# doesn't contain it.
inlined-imports: true
imports:
  # The jobs that collect the logs and record the attempt, and the agent's input.
  - shared/fix-failing-pr.md
# The Code Infra - Auditor App's credentials and the CircleCI token are secrets of a
# `code-infra-auditor` environment in the repository the workflow runs against, restricted to the
# default branch, so a workflow pushed to any other branch can't read them. Every job runs in it,
# the hourly pre-activation check included: required reviewers or a wait timer on the environment
# would stall every run.
environment:
  name: code-infra-auditor
  deployment: false
checkout:
  # Never runs on pull requests. Also skips gh-aw's agent-folder snapshot, which fails on symlinks
  # pointing outside those folders (github/gh-aw#80360).
  pull-request: false
  # The auditors' pull request branches, so the agent can fix one.
  fetch: ['code-infra-auditor/*']
tools:
  # Seconds per tool call, Bash included.
  timeout: 900
  github:
    mode: gh-proxy
    toolsets: [default]
network:
  allowed: [defaults, node]
jobs:
  # Deterministic and read-only, every run: which auditor pull requests to mark ready or pause, and
  # the one whose checks fail that the agent fixes. Its outputs are the ones shared/fix-failing-pr.md
  # reads, plus the mark_ready job's.
  scan:
    needs: [pre_activation]
    if: needs.pre_activation.outputs.activated == 'true'
    runs-on: ubuntu-slim
    permissions:
      checks: read
      statuses: read
      contents: read
      pull-requests: read
    outputs:
      failing: ${{ steps.scan.outputs.failing }}
      number: ${{ steps.scan.outputs.number }}
      sha: ${{ steps.scan.outputs.sha }}
      attempt_status: ${{ steps.scan.outputs.attempt_status }}
      ready: ${{ steps.scan.outputs.ready }}
      pause: ${{ steps.scan.outputs.pause }}
    steps:
      # The scan's scripts, from the commit this workflow runs at, so a change to them is tested
      # together with the workflow.
      - name: Check out the shepherd's scripts
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          repository: mui/mui-public
          ref: ${{ job.workflow_sha }}
          sparse-checkout: |
            .github/auditor-shepherd
            .github/ci
          path: mui-public
          persist-credentials: false
      - name: Read the auditor pull requests
        id: scan
        uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3 # v9.0.0
        env:
          MAX_ATTEMPTS: ${{ inputs.max_attempts }}
          CHECK_TIMEOUT_MINUTES: ${{ inputs.check_timeout_minutes }}
        with:
          script: |
            const { scan, ATTEMPT_STATUS } = await import(
              `${process.env.GITHUB_WORKSPACE}/mui-public/.github/auditor-shepherd/scan.mjs`
            );
            const { ready, pause, failing } = await scan({
              github,
              ...context.repo,
              maxAttempts: Number(process.env.MAX_ATTEMPTS),
              timeoutMs: Number(process.env.CHECK_TIMEOUT_MINUTES) * 60_000,
              log: core.info,
            });
            core.setOutput('ready', JSON.stringify(ready));
            core.setOutput('pause', JSON.stringify(pause));
            core.setOutput('number', failing?.number ?? '');
            core.setOutput('sha', failing?.sha ?? '');
            core.setOutput('failing', failing ? JSON.stringify(failing) : '');
            core.setOutput('attempt_status', ATTEMPT_STATUS);
  # Marks the scan's drafts ready, which requests their code owners' review, and labels the pull
  # requests the shepherd gave up on, so it skips them until a person removes the label. It runs even
  # with nothing to do: gh-aw makes the agent job depend on it, and a skipped job would skip the
  # agent. For the same reason, a pull request it can't update only warns.
  mark_ready:
    needs: [scan]
    runs-on: ubuntu-slim
    permissions:
      # GitHub gates marking a pull request ready on contents: write too.
      contents: write
      pull-requests: write
    steps:
      - name: Mark drafts ready, label given-up pull requests
        uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3 # v9.0.0
        env:
          READY: ${{ needs.scan.outputs.ready }}
          PAUSE: ${{ needs.scan.outputs.pause }}
        with:
          script: |
            const updates = [
              ...JSON.parse(process.env.READY).map((id) =>
                github.graphql(
                  `mutation ($id: ID!) {
                    markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId }
                  }`,
                  { id },
                ),
              ),
              ...JSON.parse(process.env.PAUSE).map((number) =>
                github.rest.issues.addLabels({
                  ...context.repo,
                  issue_number: number,
                  labels: ['ai: paused'],
                }),
              ),
            ];
            for (const outcome of await Promise.allSettled(updates)) {
              if (outcome.status === 'rejected') {
                core.warning(outcome.reason.message);
              }
            }
steps:
  - name: Set up pnpm
    uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
    with:
      # The agent's sandbox mounts the tool cache but not the home directory, where pnpm goes by
      # default. The PATH entry the action adds carries over into the sandbox.
      dest: ${{ runner.tool_cache }}/pnpm
safe-outputs:
  # No run-status comments, such as one per pushed commit: the agent only comments when a person
  # needs to act.
  activation-comments: false
  # The jobs that publish the outputs use the Code Infra - Auditor App: pushes with GITHUB_TOKEN
  # don't trigger GitHub Actions, and MUI repositories require Actions checks.
  github-app:
    client-id: ${{ secrets.CODE_INFRA_AUDITOR_CLIENT_ID }}
    private-key: ${{ secrets.CODE_INFRA_AUDITOR_PRIVATE_KEY }}
  # Links to CI providers (CircleCI) in the report aren't redacted.
  allowed-domains: [default-safe-outputs]
  # Only to the pull request the scan picked, which the auditors' App must have opened.
  push-to-pull-request-branch:
    target: ${{ needs.scan.outputs.number }}
    required-author: app/code-infra-auditor
    max: 1
    if-no-changes: ignore
    # Dependency fixes change manifests and the lockfile, which the protected set otherwise blocks.
    protected-files:
      policy: blocked
      exclude:
        - package.json
        - pnpm-lock.yaml
        - pnpm-workspace.yaml
  add-comment:
    target: ${{ needs.scan.outputs.number }}
    max: 1
    # Only the latest report stays in view.
    hide-older-comments: true
---

# Fix a failing auditor pull request

An auditor workflow opened a pull request in this repository (`${{ github.repository }}`), and some
of its checks fail. Find out why, fix what its changes caused, and say what you found. Read the
repository's own instructions (`AGENTS.md`/`CLAUDE.md`) first; they override anything here.

## Input

- `/tmp/gh-aw/agent/failing-pr.json`: the pull request's `number`, `branch` (fetched locally,
  without history), head commit `sha`, the names of its failing or cancelled checks (`failed`), and
  the required checks that never reported (`missing`): their CI didn't run, so reproduce them.

The diff, the failing checks' logs and how to read them are under "The failing pull request" above.

## Find the cause

Switch to the branch (`git switch <branch>`). When its head isn't `sha`, the branch moved since
the checks ran: report that and stop. Install its dependencies with `pnpm install --frozen-lockfile`.
When that fails because the lockfile doesn't match the manifests, that's a failure to fix: run
`pnpm install`, then `pnpm dedupe`.

For each failing check, find the command it runs (the CI configuration, such as
`.circleci/config.yml` or `.github/workflows/`, names it), run it, or its part that covers the
changed files, and read the failure. The log is what CI hit: a different failure you reproduce
locally isn't the one to explain. Then decide:

- **Caused by the pull request:** the failure is in or because of what it changed (a lint or format
  error on a changed line, a type error, a broken link it introduced, a test of what it changed).
- **Not caused by it:** the same failure happens on the default branch, it's in code the pull
  request doesn't touch, or it's a flaky or infrastructure failure (timeouts, network, a runner
  problem) that passes when run again. A cancelled check is this: it needs a rerun, not a cause.

## Fix

Fix what the pull request caused, the way its author would have done it right the first time,
without changing what the pull request is for. Never skip or loosen tests, lint rules or type
checks, add suppression comments, or edit CI configuration. When a change can't be fixed without
that, revert that part of the pull request instead and say so. Rerun the failing command to confirm
it passes, and Prettier on the files you changed.

Commit on the branch, with a message that says what failed and how you fixed it, then call
`push_to_pull_request_branch`. Keep every commit already on the branch. A push reruns every check,
so push a fix even when other checks failed for reasons the pull request didn't cause.

## Report

Call `add_comment` only when a person needs to act or to know: a failure the pull request didn't
cause (when that's the only failure, don't push, so a person can rerun or look into it), one you
couldn't fix, or a change that departs from what the pull request set out to do, such as a part you
reverted or a behavior you changed. A fix that keeps the pull request's intent and needed no
judgment, such as a lint error, gets no comment: its commit message is the record.

Keep the comment short: one line per check with what failed and why, quoting the error, then what
a person should do, if anything. Leave out checks you fixed without judgment. No headings, no account of how you investigated, and no guesses
about causes you didn't confirm. For example:

> `ci/circleci: test_unit`: not caused by this pull request. `mainThread.test.ts` is flaky
> (`expected 199.99999999999994 to be greater than or equal to 200`). Rerun the job.
