# MUI Public

Mono-repository for the MUI organization with code that can be public.\
See https://github.com/mui/mui-private for code that needs to be private.

## Documentation

You can [read the Infra documentation here](./docs/README.md).

## Applications

### Frontend Public

- URL: [frontend-public.mui.com](https://frontend-public.mui.com/)
- Source: `/apps/code-infra-dashboard/`
- Hosting: https://dashboard.render.com/web/srv-d5fq2j0gjchc73e9st5g
- [Docs](./apps/code-infra-dashboard/#readme)

### MUI Internal

- URL: [mui-internal.netlify.app](https://mui-internal.netlify.app)
- Source: `/docs/`
- Hosting: https://app.netlify.com/projects/mui-internal/overview
- [Docs](./docs/#readme)
- Website for MUI internal packages, for example, hosts docs-infra.
  This is equivalent to https://backoffice.mui.com/ but for public logic.

## Packages

### [docs-infra](./packages/docs-infra/)

- Source: `/packages/docs-infra/`
- [Docs](./packages/docs-infra/README.md)

### [code-infra](./packages/code-infra/)

- Source: `/packages/code-infra/`
- [Docs](./packages/code-infra/README.md)

## Agent skills

This repo ships agent skills under [`skills/`](./skills/) (for example, `mui-triage`). Install them into a repo's agent skills directory with the [`skills`](https://github.com/vercel-labs/skills) CLI:

```bash
npx skills add mui/mui-public --skill mui-triage
```

Notes:

- Omit `--skill <name>` to install every skill this repo ships.
- Add `-g` to install into the global agent directory, or `--copy` where symlinks aren't supported (for example, Windows). When a coding agent is detected, the install runs non-interactively.

To refresh installed skills later (`npx skills add` copies the content into your repo):

```bash
npx skills update
```

In Claude Code, you can install them as a plugin instead, which tracks `master` without copying files into your repo. Run this inside the repo where you want the skills:

```bash
claude plugin marketplace add mui/mui-public
claude plugin install code-infra@mui-public --scope local
```

The skills are then available as `/code-infra:<skill>` (for example, `/code-infra:mui-renovate-triage`). They're enabled only for you and only in that repo: `--scope local` records this in `.claude/settings.local.json`, which isn't committed. Use `--scope user` to enable them in every repo instead. To stay on the latest `master`, enable auto-update for the `mui-public` marketplace under `/plugin` → **Marketplaces**, or run `claude plugin update code-infra@mui-public`.

To enable the skills for everyone who works in a repo, use `--scope project`, which writes to the committed `.claude/settings.json`. Also add the marketplace there, so Claude Code knows where to install the plugin from for teammates who haven't added it:

```json
{
  "extraKnownMarketplaces": {
    "mui-public": {
      "source": { "source": "github", "repo": "mui/mui-public" }
    }
  },
  "enabledPlugins": {
    "code-infra@mui-public": true
  }
}
```

### Renovate PR workflow

Use [mui-renovate-triage](./skills/mui-renovate-triage/SKILL.md) to fetch a deterministic snapshot of open Renovate PRs and review them one at a time. For each PR, it shows a summary and link, asks whether to merge or continue when CI passes, and runs mui-renovate-fix when CI fails. Follow-up requests continue through the original snapshot without a persistent queue. Request read-only review to skip fixes.

Use [mui-renovate-fix](./skills/mui-renovate-fix/SKILL.md) when you want to implement a dependency-related fix or migration identified during triage, such as an API adaptation, peer dependency mismatch, or reproducible failure caused by an update. It picks the best adaptation first, then opens a source-only draft PR when that fix works with both dependency versions. Otherwise, it updates a single-dependency Renovate PR or extracts the culprit bump and adaptation from a grouped PR into a new draft PR. You can also invoke it directly with a Renovate PR URL; it diagnoses the issue first.

For example, ask the agent to "Use mui-renovate-triage to review the open Renovate PRs", then respond with "merge" or "continue" as it presents each passing PR. Visual approval alone, external-service failures, and unrelated flaky tests do not call for a dependency fix.

## Agentic workflows

### Dependabot alerts

The reusable [Dependabot fix workflow](./.github/workflows/dependabot-fix-workflow.md) (GitHub Agentic Workflows) clears the open Dependabot security alerts that dependency-update tooling leaves open, typically vulnerable transitive dependencies. Per package, an agent picks the least invasive fix the dependency policy allows. It batches the fixes within current major versions into one PR and gives each major-version fix its own, and reports in an issue the alerts that need a decision. Alerts that are deliberately left unfixed should be dismissed, so it stops proposing them.

Repositories call its compiled `dependabot-fix-workflow.lock.yml` on their own schedule, like [mui-public does daily](./.github/workflows/dependabot-fix.yml), and it runs against the calling repository. Each repository running it needs:

- The four `ANTHROPIC_*` repository variables the Claude workflows use, with the Anthropic federation rule accepting the repository's default-branch OIDC subject.
- The [Code Infra - Auditor](https://github.com/apps/code-infra-auditor) GitHub App installed.
- A `code-infra-auditor` environment, restricted to the default branch, with the App's `CODE_INFRA_AUDITOR_CLIENT_ID` and `CODE_INFRA_AUDITOR_PRIVATE_KEY` as environment secrets. The caller passes both under `secrets:`: a reusable workflow gets no secret the caller doesn't pass.
- An exemption for `refs/heads/code-infra-auditor/*` in any ruleset that restricts branch creation.

After editing the workflow, recompile it with `gh aw compile dependabot-fix-workflow`.

### Ahrefs Site Audit

The reusable [Ahrefs audit workflow](./.github/workflows/ahrefs-audit-workflow.md) fixes what the Ahrefs Site Audit crawl of a repository's site reports. A step before the agent reads the crawl's issues with the Ahrefs API, keeps the pages the repository builds, and re-checks link targets; the agent then fixes the source, typically a shared template. It opens a pull request per Ahrefs issue category (links, redirects and external pages together), and later runs add their fixes to those while they're open.

Repositories call its compiled `ahrefs-audit-workflow.lock.yml` with their Site Audit `project_id` and the site paths they build (`include_paths`, `exclude_paths`). It needs the same setup as the Dependabot fix workflow, plus an `AHREFS_API_KEY` secret in the `code-infra-auditor` environment, which the caller passes along. Each run costs about 550 Ahrefs API units. After editing it, recompile it with `gh aw compile ahrefs-audit-workflow`.

### Auditor shepherd

The auditors open their pull requests as drafts, as the Code Infra - Auditor App. The reusable [auditor shepherd](./.github/workflows/auditor-shepherd-workflow.md) looks after the App's pull requests: a plain job marks a draft ready, which requests its code owners' review, once every check the branch's rulesets require has reported and all its checks pass, and when one fails or is cancelled, an agent reproduces the failure, and fixes what the pull request's own changes caused. It comments only when a person needs to act, such as on a failure the pull request didn't cause; each attempt is an `auditor-shepherd` commit status linking the run. A required check that hasn't reported two hours after the last commit (`check_timeout_minutes`) counts as failing. The agent only runs when a pull request fails, once per commit and three times per pull request at most (`max_attempts`); once those run out, the draft is marked ready anyway, so it doesn't sit unnoticed, and labeled `ai: paused`. The same caller labels a pull request `ai: paused` when a person pushes to it or turns it back into a draft, through the reusable [`ai-pause-workflow.yml`](./.github/workflows/ai-pause-workflow.yml). The shepherd skips labeled pull requests; removing the label hands one back, with its attempts counted afresh.

Repositories call its compiled `auditor-shepherd-workflow.lock.yml` hourly, and `ai-pause-workflow.yml` on pushes to `code-infra-auditor/**` branches and on `pull_request: converted_to_draft`, like [mui-public does](./.github/workflows/auditor-shepherd.yml). It needs the same setup as the Dependabot fix workflow, plus a `CIRCLECI_READ_TOKEN` secret in the `code-infra-auditor` environment, which the caller passes along: a read-only CircleCI personal API token, so its [log collector](./.github/ci/logs.mjs) can read a private CircleCI project's failure logs: a failing check whose log can't be fetched fails the run instead of reaching the agent. All its jobs, the agent's included, run in that environment, so the Anthropic federation rule must accept the environment's OIDC subject (`repo:<owner>/<repo>:environment:code-infra-auditor`). After editing it, recompile it with `gh aw compile auditor-shepherd-workflow`.

### Renovate fix

The reusable [Renovate fixer](./.github/workflows/renovate-fix-workflow.md) runs the [mui-renovate-fix](./skills/mui-renovate-fix/SKILL.md) skill on Renovate's failing pull requests. A plain job picks one whose checks have finished and failed, on the default branch, that isn't labeled `on hold` or `ai: paused` and has no open fix pull request, and fetches the failing checks' logs with the shepherd's [log collector](./.github/ci/logs.mjs). An agent then follows the skill, from the workflow's own commit, and opens the fix as its own draft pull request against the default branch, as the Code Infra - Auditor App, so the [auditor shepherd](#auditor-shepherd) follows up on its checks. It never pushes to Renovate's branch. When a person needs to decide, such as on a failure the update didn't cause or a behavior change, it comments on the Renovate pull request instead. Each attempt is a `renovate-fix` commit status; Renovate's rebases keep counting, up to two attempts per pull request (`max_attempts`). Like the shepherd's, a required check that hasn't reported two hours after the last commit (`check_timeout_minutes`) counts as failing.

Repositories call its compiled `renovate-fix-workflow.lock.yml` hourly, and `ai-pause-workflow.yml` on pushes to `renovate/**` branches and on `pull_request: converted_to_draft`, like [mui-public does](./.github/workflows/renovate-fix.yml), with the same setup as the auditor shepherd. After editing it, recompile it with `gh aw compile renovate-fix-workflow`.

## Versioning

Steps:

1. Checkout latest master
1. Run `pnpm release:prepare`
1. Run `pnpm release:version`
1. Open PR with the changes

## Publishing

Steps:

1. Merge versioning PR
1. Checkout release commit on master
1. Run `pnpm release:prepare`
1. Run `pnpm release:publish`
