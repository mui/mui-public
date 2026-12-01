import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import * as core from '@actions/core';
import { context as workflowContext, getOctokit } from '@actions/github';

const require = createRequire(import.meta.url);
const workflowPath = path.resolve(import.meta.dirname, '../../claude-review.yml');

/**
 * Pulls the inline `script: |` block of the `Publish review` step out of the workflow, so the
 * test runs exactly what GitHub runs. The workflow is reusable from other repos, so the script
 * can't live in a file the caller's checkout would need.
 */
function readPublishScript() {
  const lines = fs.readFileSync(workflowPath, 'utf8').split('\n');
  const stepStart = lines.findIndex((line) => line.trim() === '- name: Publish review');
  const scriptStart = lines.findIndex(
    (line, index) => index > stepStart && line.trim() === 'script: |',
  );
  const body = [];
  let indent = null;
  for (const line of lines.slice(scriptStart + 1)) {
    if (line.trim() === '') {
      body.push('');
      continue;
    }
    const lineIndent = line.length - line.trimStart().length;
    indent ??= lineIndent;
    if (lineIndent < indent) {
      break;
    }
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

const AsyncFunction = (async () => {}).constructor;
const publish = new AsyncFunction('require', 'core', 'github', 'context', readPublishScript());

const originalExitCode = process.exitCode;
// `core.summary` caches the summary path on first use, so every test shares one file.
const summaryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-review-summary-'));
const summaryFile = path.join(summaryDir, 'summary.md');
fs.writeFileSync(summaryFile, '');

afterAll(() => {
  fs.rmSync(summaryDir, { recursive: true, force: true });
});

async function runPublish(env) {
  vi.stubEnv('GITHUB_STEP_SUMMARY', summaryFile);
  vi.stubEnv('COMMENT_ID', '7');
  vi.stubEnv('REVIEW_DEPTH', 'medium');
  vi.stubEnv('REVIEW_MODEL', 'opus-5-5');
  vi.stubEnv('REASONING_EFFORT', 'high');
  vi.stubEnv('RUN_URL', 'https://example.test/run');
  vi.stubEnv('EXECUTION_FILE', '');
  vi.stubEnv('CLAUDE_CONCLUSION', '');
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }

  const githubFetch = vi.fn(/** @type {typeof fetch} */ (async () => Response.json({ id: 7 })));
  const github = getOctokit('test-github-token', { request: { fetch: githubFetch } });
  const context = {
    ...workflowContext,
    repo: { owner: 'mui', repo: 'base-ui' },
    issue: { owner: 'mui', repo: 'base-ui', number: 42 },
  };
  const output = [];
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output.push(String(chunk));
    return true;
  });

  try {
    await publish(require, core, github, context);
  } finally {
    stdout.mockRestore();
  }

  const requests = githubFetch.mock.calls.map(([url, options]) => ({
    url,
    method: options?.method,
  }));
  expect(requests).toEqual([
    { url: 'https://api.github.com/repos/mui/base-ui/issues/comments/7', method: 'PATCH' },
  ]);
  const { body } = JSON.parse(String(githubFetch.mock.calls[0][1]?.body));
  const errors = output
    .map((chunk) => chunk.trim())
    .filter((line) => line.startsWith('::error::'))
    .map((line) => line.slice('::error::'.length));
  expect(process.exitCode === 1).toBe(errors.length > 0);
  return { comment: body.split('\n\n---\n\n')[0], failure: errors[0] };
}

afterEach(() => {
  process.exitCode = originalExitCode;
  vi.unstubAllEnvs();
});

describe('claude-review Publish review', () => {
  it('reports a skipped action run when the step succeeded without a conclusion', async () => {
    const { comment, failure } = await runPublish({ CLAUDE_OUTCOME: 'success' });

    const expected = "The Claude action skipped this run (see the step's warning, e.g. a fork PR).";
    expect(comment).toBe(expected);
    expect(failure).toBe(expected);
  });

  it('reports a missing report when Claude ran but its transcript is gone', async () => {
    const { comment, failure } = await runPublish({
      CLAUDE_OUTCOME: 'success',
      CLAUDE_CONCLUSION: 'success',
      EXECUTION_FILE: path.join(os.tmpdir(), 'claude-review-missing-execution.json'),
    });

    expect(comment).toBe('The review finished without producing a report.');
    expect(failure).toBe('The review finished without producing a report.');
  });

  it('publishes the review from a completed transcript without failing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-review-'));
    const file = path.join(dir, 'execution.json');
    fs.writeFileSync(
      file,
      JSON.stringify([
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: '## Review\n\nLooks good.',
          num_turns: 3,
          duration_ms: 65000,
          total_cost_usd: 1.5,
        },
      ]),
    );

    try {
      const { comment, failure } = await runPublish({
        CLAUDE_OUTCOME: 'success',
        CLAUDE_CONCLUSION: 'success',
        EXECUTION_FILE: file,
      });

      expect(comment).toBe('## Review\n\nLooks good.');
      expect(failure).toBe(undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
