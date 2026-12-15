// Reads who pushed to a pull request and which of its commits a workflow already attempted to fix,
// the same way in every workflow that fixes pull requests it didn't write.

/**
 * The pull request selection `takenOver` and `attemptedCommits` read: its recent commits, and the
 * heads its force-pushes replaced, each with the workflow's own commit status. A pull request has a
 * few commits of its own plus at most one per attempt, well within 20.
 * @param {string} context The commit status the workflow records its attempts with.
 */
export function historyFields(context) {
  const status = `status { context(name: ${JSON.stringify(context)}) { state } }`;
  return `history: commits(last: 20) { nodes { commit {
    oid
    parents { totalCount }
    authors(first: 1) { nodes { user { login } } }
    ${status}
  } } }
  pushes: timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT], last: 50) { nodes {
    ... on HeadRefForcePushedEvent { beforeCommit { oid ${status} } }
  } }`;
}

/**
 * Whether a person pushed to the pull request: a workflow would treat their work in progress as
 * the pull request's own. Apps commit as `[bot]` accounts, or with no GitHub user; an agent's
 * co-author trailer names a person's account, so only the main author counts. Merge commits, such
 * as from GitHub's "Update branch", don't count.
 * @param {any} pullRequest Selected with `historyFields`.
 */
export function takenOver(pullRequest) {
  return pullRequest.history.nodes.some(({ commit }) => {
    const login = commit.authors.nodes[0]?.user?.login;
    return commit.parents.totalCount === 1 && login && !login.endsWith('[bot]');
  });
}

/**
 * Whether the workflow may still attempt a fix, counting the commits it marked with its status, one
 * per attempt, including heads a force-push replaced, such as Renovate's rebases.
 * @param {any} pullRequest Selected with `historyFields`.
 * @param {number} maxAttempts
 * @returns {'exhausted' | 'tried' | null} `exhausted` when out of attempts, `tried` when it already
 *   attempted the current head, or `null` when it may attempt one.
 */
export function attemptStatus(pullRequest, maxAttempts) {
  const commits = [
    ...pullRequest.history.nodes.map(({ commit }) => commit),
    ...pullRequest.pushes.nodes.map((push) => push.beforeCommit).filter(Boolean),
  ];
  const attempted = new Set(
    commits.filter((commit) => commit.status?.context).map((commit) => commit.oid),
  );
  // Out of attempts wins over attempted at this commit: the last attempt may leave the head
  // unchanged.
  if (attempted.size >= maxAttempts) {
    return 'exhausted';
  }
  return attempted.has(pullRequest.headRefOid) ? 'tried' : null;
}
