// Decides what the auditor shepherd does with one of the auditors' open pull requests, from the
// pull request as its scan step's GraphQL query returns it. Pure, so the decision is tested without
// GitHub; the workflow does the fetching and the mutations.
import { summarizeChecks } from '../ci/checks.mjs';

// A person who pushed to the pull request took it over: the shepherd would treat their work in
// progress as the pull request's own. The auditors and the agent commit as the App, a `[bot]`
// account; the agent's co-author trailer names a person's account, so only the main author counts.
// Merge commits, such as from GitHub's "Update branch", don't count.
function takenOver(pullRequest) {
  return pullRequest.history.nodes.some(({ commit }) => {
    const login = commit.authors.nodes[0]?.user?.login;
    return commit.parents.totalCount === 1 && login && !login.endsWith('[bot]');
  });
}

function statusOf(pullRequest, { required, maxAttempts, timeoutMs, now }) {
  if (takenOver(pullRequest)) {
    return { status: 'taken over' };
  }
  const commit = pullRequest.commits.nodes[0].commit;
  const { reported, failed, pending } = summarizeChecks(commit.statusCheckRollup, {
    // The shepherd's own record of a fix attempt.
    exclude: ['auditor-shepherd'],
  });
  const missing = [...required].filter((name) => !reported.includes(name));
  if (reported.length > 0 && missing.length === 0 && failed.length === 0 && pending.length === 0) {
    return { status: 'passing' };
  }
  // A required check that still hasn't reported once the timeout has passed blocks the pull request
  // too: its CI never ran.
  const overdue = now - Date.parse(commit.committedDate) > timeoutMs ? missing : [];
  if (failed.length === 0 && overdue.length === 0) {
    return { status: 'pending' };
  }
  // The commits the record job marked with an `auditor-shepherd` status, one per fix attempt. Out
  // of attempts wins over attempted at this commit: the last attempt may leave the head unchanged.
  const attempted = new Set(
    pullRequest.history.nodes
      .filter(({ commit: { status } }) => status?.context)
      .map(({ commit: { oid } }) => oid),
  );
  if (attempted.size >= maxAttempts) {
    return { status: 'exhausted' };
  }
  if (attempted.has(pullRequest.headRefOid)) {
    return { status: 'tried' };
  }
  return { status: 'fixable', failed, missing: overdue };
}

/**
 * @param {any} pullRequest One of the scan query's search results.
 * @param {{ required: Iterable<string>, maxAttempts: number, timeoutMs: number, now: number }} options
 *   The check names the base branch requires, the fix attempts allowed, how long a required check
 *   may stay unreported, and the current time in milliseconds.
 * @returns {{ status: 'taken over' | 'passing' | 'pending' | 'exhausted' | 'tried' | 'fixable',
 *   ready: boolean, failed?: string[], missing?: string[] }} What to do: hand a `fixable` one to the
 *   agent with its failed and overdue checks, and mark a `ready` one ready for review.
 */
export function decide(pullRequest, options) {
  const decision = statusOf(pullRequest, options);
  // A draft goes to review once its checks pass, or once the shepherd is out of attempts so it
  // doesn't sit unnoticed, but only once: never after a person turned it back into a draft.
  const ready =
    (decision.status === 'passing' || decision.status === 'exhausted') &&
    pullRequest.isDraft &&
    pullRequest.draftChanges.filteredCount === 0;
  return { ...decision, ready };
}
