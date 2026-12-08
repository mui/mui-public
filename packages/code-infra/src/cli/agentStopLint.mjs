import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const claudeFormat = { retryFlags: ['stop_hook_active'], decision: 'block' };
const HOOK_FORMATS = new Map([
  ['claude', claudeFormat],
  ['codex', claudeFormat],
  [
    'antigravity',
    { retryFlags: ['continuationActive', 'continuation_active'], decision: 'continue' },
  ],
]);

/** @param {...string} args */
function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' });
}

/** @param {string} baseBranch */
function findChangedFiles(baseBranch) {
  const remoteRef = `refs/remotes/origin/${baseBranch}`;
  const remote = spawnSync('git', ['rev-parse', '--verify', '--quiet', remoteRef], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (remote.error) {
    throw remote.error;
  }
  if (remote.status !== 0 && remote.status !== 1) {
    throw new Error(`Could not resolve ${remoteRef}: ${remote.stderr.trim() || remote.signal}`);
  }
  const base = remote.status === 0 ? git('merge-base', 'HEAD', remoteRef).trim() : 'HEAD';
  const changed = git('diff', '--name-only', '-z', '--diff-filter=d', base, '--');
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z');
  return [...new Set([...changed.split('\0'), ...untracked.split('\0')])]
    .filter((file) => /\.(?:[cm]?[jt]sx?|md)$/.test(file))
    .sort();
}

/** @param {{ format: string, baseBranch: string }} options */
export function runStopLint({ format, baseBranch }) {
  const adapter = HOOK_FORMATS.get(format);
  if (!adapter) {
    throw new Error(
      `Unknown agent hook format "${format}". Valid formats: ${[...HOOK_FORMATS.keys()].join(', ')}.`,
    );
  }

  const payload = JSON.parse(readFileSync(0, 'utf8').trim() || '{}');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Expected a JSON object on stdin.');
  }
  if (adapter.retryFlags.some((flag) => payload[flag] === true)) {
    return null;
  }

  process.chdir(git('rev-parse', '--show-toplevel').replace(/\r?\n$/, ''));
  const files = findChangedFiles(baseBranch);
  if (!files.length) {
    return null;
  }

  const failures = [];
  for (const [tool, ...flags] of [
    ['eslint', '--max-warnings', '0', '--no-warn-ignored'],
    ['prettier', '--check', '--ignore-unknown'],
  ]) {
    const result = spawnSync('pnpm', ['exec', tool, ...flags, '--', ...files], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    if (result.status !== 0) {
      const output = [result.stdout, result.stderr, result.error?.message]
        .filter(Boolean)
        .join('\n')
        .trim();
      failures.push(output || `${tool} exited with ${result.signal ?? result.status}.`);
    }
  }
  if (!failures.length) {
    return null;
  }

  return {
    decision: adapter.decision,
    reason: `ESLint/Prettier failed on files you changed. Fix these before finishing:\n${failures.join('\n')}`,
  };
}
