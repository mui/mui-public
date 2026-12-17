// The auditor shepherd's scan: which of the auditors' open pull requests to mark ready, which to
// pause, and which one the agent should fix. It only reads; the workflow acts on the result.
import { listPullRequests } from '../ci/pull-requests.mjs';

/**
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {number} options.maxAttempts
 * @param {number} options.timeoutMs
 * @param {(message: string) => void} options.log
 */
export async function scan({ github, owner, repo, maxAttempts, timeoutMs, log }) {
  const { pullRequests } = await listPullRequests({
    github,
    owner,
    repo,
    search: 'author:app/code-infra-auditor',
    // The workflow's record_attempt job writes it.
    attemptStatus: 'auditor-shepherd',
    maxAttempts,
    timeoutMs,
  });
  for (const pullRequest of pullRequests) {
    log(`#${pullRequest.number}: checks ${pullRequest.checks}, attempts ${pullRequest.attempts}`);
  }
  // Once out of attempts, a person takes over: the draft goes to review so it doesn't sit
  // unnoticed, and the paused label keeps the shepherd away until they remove it.
  const givenUp = pullRequests.filter(
    (pullRequest) => pullRequest.checks === 'failing' && pullRequest.attempts === 'exhausted',
  );
  const fixable = pullRequests.find(
    (pullRequest) => pullRequest.checks === 'failing' && pullRequest.attempts === 'available',
  );
  return {
    // Node IDs of the drafts to mark ready.
    ready: pullRequests
      .filter(
        (pullRequest) =>
          pullRequest.isDraft &&
          (pullRequest.checks === 'passing' || givenUp.includes(pullRequest)),
      )
      .map((pullRequest) => pullRequest.id),
    pause: givenUp.map((pullRequest) => pullRequest.number),
    // The oldest.
    failing: fixable
      ? {
          number: fixable.number,
          branch: fixable.branch,
          sha: fixable.sha,
          failed: fixable.failed,
          missing: fixable.missing,
        }
      : null,
  };
}
