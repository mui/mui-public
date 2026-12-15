// Decides whether the Renovate fixer works on one of Renovate's open pull requests, from the pull
// request as its scan step's GraphQL query returns it. Pure, so the decision is tested without
// GitHub; the workflow does the fetching.
import { summarizeChecks } from '../ci/checks.mjs';

// A person who pushed to the Renovate branch took it over. Renovate's own commits have no GitHub
// user, or a `[bot]` one; merge commits don't count.
function takenOver(pullRequest) {
  return pullRequest.history.nodes.some(({ commit }) => {
    const login = commit.authors.nodes[0]?.user?.login;
    return commit.parents.totalCount === 1 && login && !login.endsWith('[bot]');
  });
}

// The commits the record job marked with a `renovate-fix` status, one per fix attempt. Renovate
// rebases by force-pushing, and the statuses of the heads it replaced still count.
function attemptedCommitsOf(pullRequest) {
  const commits = [
    ...pullRequest.history.nodes.map(({ commit }) => commit),
    ...pullRequest.pushes.nodes.map((push) => push.beforeCommit).filter(Boolean),
  ];
  return new Set(commits.filter((commit) => commit.status?.context).map((commit) => commit.oid));
}

/**
 * @param {any} pullRequest One of the scan query's search results.
 * @param {{ defaultBranch: string, maxAttempts: number, fixBodies: string[] }} options The
 *   repository's default branch, the fix attempts allowed per pull request, and the descriptions
 *   of the App's open pull requests, which link the Renovate pull request they fix.
 * @returns {{ status: string, failed?: string[] }} `fixable`, with the failed checks to hand to
 *   the agent, or why the pull request is skipped.
 */
export function decide(pullRequest, { defaultBranch, maxAttempts, fixBodies }) {
  if (pullRequest.baseRefName !== defaultBranch) {
    return { status: 'not on the default branch' };
  }
  // A person put the update on hold.
  if (pullRequest.labels.nodes.some((label) => label.name === 'on hold')) {
    return { status: 'on hold' };
  }
  const { failed, pending } = summarizeChecks(
    pullRequest.commits.nodes[0].commit.statusCheckRollup,
    // The fixer's own record of a fix attempt.
    { exclude: ['renovate-fix'] },
  );
  // Argos fails while screenshot changes wait for a person's review, which the agent can't do.
  const fixable = failed.filter((name) => !/^argos\b/i.test(name));
  if (fixable.length === 0) {
    return { status: 'not failing' };
  }
  if (pending.length > 0) {
    return { status: 'checks still running' };
  }
  if (takenOver(pullRequest)) {
    return { status: 'a person pushed to it' };
  }
  if (fixBodies.some((body) => new RegExp(`(/pull/|#)${pullRequest.number}\\b`).test(body))) {
    return { status: 'a fix pull request is open' };
  }
  const attempted = attemptedCommitsOf(pullRequest);
  if (attempted.size >= maxAttempts) {
    return { status: 'out of fix attempts' };
  }
  if (attempted.has(pullRequest.headRefOid)) {
    return { status: 'already attempted at this commit' };
  }
  return { status: 'fixable', failed: fixable };
}
