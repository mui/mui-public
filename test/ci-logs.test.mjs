import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';

/** @param {Record<string, {token?: string, body?: object | string, status?: number, redirectTo?: string}>} responses
 * @param {string} [token]
 * @param {string[]} [args]
 */
function runLogs(responses, token = '', args = ['circleci', 'example/project', '123']) {
  const directory = mkdtempSync(join(import.meta.dirname, '.ci-logs-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const script = join(directory, 'ci-logs.mjs');
  copyFileSync(
    new URL('../skills/mui-renovate-triage/scripts/ci-logs.mjs', import.meta.url),
    script,
  );
  const output = join(directory, 'job.log');
  const boundary = `
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { promisify } from 'node:util';
    childProcess.execFile = Object.assign(() => {}, {
      [promisify.custom]: async (command, args) => {
        if (command === 'gh' && args.includes('456')) {
          throw Object.assign(new Error('Failed to download job log'), { code: 1 });
        }
        if (command !== 'gh' || JSON.stringify(args) !== JSON.stringify([
          'run', 'view', '--repo', 'example/project', '--job', '123', '--log',
        ])) {
          throw new Error('Unexpected gh invocation');
        }
        return { stdout: 'GitHub job failed\\n' };
      },
    });
    syncBuiltinESMExports();
    const responses = ${JSON.stringify(responses)};
    globalThis.fetch = async (url, options) => {
      const response = responses[url];
      const headers = new Headers(options.headers);
      if (!response || (headers.get('Circle-Token') ?? headers.get('Authorization') ?? '') !== (response.token ?? '')) {
        throw new Error('Unexpected provider request');
      }
      if (response.redirectTo) {
        if (options.redirect === 'manual') {
          return Response.redirect(response.redirectTo);
        }
        if (options.redirect === 'error') {
          throw new TypeError('fetch failed');
        }
        return fetch(response.redirectTo, options);
      }
      return Response.json(response.body ?? null, { status: response.status ?? 200 });
    };
  `;
  const result = spawnSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(boundary)}`, script, ...args, output],
    {
      encoding: 'utf8',
      env: {
        CIRCLECI_TOKEN: token,
      },
    },
  );
  return { ...result, output };
}

const jobUrl = 'https://circleci.com/api/v1.1/project/github/example/project/123';
const outputUrl = 'https://logs.example.com/123';

test('authenticates the CircleCI job request and saves sanitized failed steps', () => {
  const result = runLogs(
    {
      [jobUrl]: {
        token: 'test-token',
        body: {
          steps: [
            { name: 'Build', actions: [{ status: 'success', output_url: 'unused' }] },
            { name: 'Test', actions: [{ status: 'failed', output_url: outputUrl }] },
            { name: 'Upload', actions: [{ status: 'timedout' }] },
          ],
        },
      },
      [outputUrl]: { body: [{ message: '\u001b[31mtest failed\u001b[0m\n' }] },
    },
    'test-token',
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(result.output, 'utf8'), '\nSTEP: Test\ntest failed\n');
  assert.deepEqual(JSON.parse(result.stdout), {
    log: result.output,
    empty: false,
    candidates: [{ line: 3, text: 'test failed' }],
  });
});

test('rejects a cross-origin redirect for authenticated CircleCI requests', () => {
  const redirectUrl = 'https://other.example.com/job';
  const result = runLogs(
    {
      [jobUrl]: { token: 'test-token', redirectTo: redirectUrl },
      [redirectUrl]: {
        token: 'test-token',
        body: { steps: [{ name: 'Test', actions: [{ failed: true, output_url: outputUrl }] }] },
      },
      [outputUrl]: { body: [{ message: 'test failed\n' }] },
    },
    'test-token',
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /CI log request failed: HTTP 302/);
  assert.equal(existsSync(result.output), false);
});

test('fails when CircleCI provides no failed-step log content', () => {
  const result = runLogs({
    [jobUrl]: {
      body: {
        steps: [
          { name: 'Test', actions: [{ failed: true, output_url: outputUrl }] },
          { name: 'Upload', actions: [{ status: 'timedout' }] },
        ],
      },
    },
    [outputUrl]: { body: [{ message: '\u001b[31m \u001b[0m' }] },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /CI log retrieval returned no log content/);
  assert.equal(existsSync(result.output), false);
});

test('explains how to authenticate after CircleCI rejects an anonymous job request', () => {
  const result = runLogs({ [jobUrl]: { status: 404 } });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /HTTP 404.*CIRCLECI_TOKEN/);
  assert.equal(existsSync(result.output), false);
});

test.each(['123', 'https://github.com/example/project/actions/runs/42/job/123#step:2:1'])(
  'saves GitHub Actions job logs from gh for %s',
  (job) => {
    const result = runLogs({}, '', ['github', 'example/project', job]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(result.output, 'utf8'), 'GitHub job failed\n');
  },
);

test('fails without writing a log when gh cannot download it', () => {
  const result = runLogs({}, '', ['github', 'example/project', '456']);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /GitHub Actions log request failed \(gh: 1\)/);
  assert.equal(existsSync(result.output), false);
});

test('rejects a GitHub Actions job URL for a different repository', () => {
  const result = runLogs({}, '', [
    'github',
    'example/project',
    'https://github.com/other/project/actions/runs/42/job/123',
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /GitHub Actions job URL does not match OWNER\/REPO/);
  assert.equal(existsSync(result.output), false);
});

const workflowId = '7c60b2c2-4974-4ca9-8590-433c6a323102';
const jobId = '9bd2cf4d-43e3-4dc1-8d4d-5aff98564fc8';
const workflowUrl = `https://circleci.com/api/v2/workflow/${workflowId}/job`;
const circleJobArgs = [
  'circleci',
  'example/project',
  `https://app.circleci.com/workflow/${workflowId}/job/${jobId}`,
];

test('resolves a CircleCI job UUID on a later workflow page and saves its log', () => {
  const result = runLogs(
    {
      [workflowUrl]: { token: 'test-token', body: { items: [], next_page_token: 'next+page' } },
      [`${workflowUrl}?page-token=next%2Bpage`]: {
        token: 'test-token',
        body: { items: [{ id: jobId, project_slug: 'gh/example/project', job_number: 123 }] },
      },
      [jobUrl]: {
        token: 'test-token',
        body: { steps: [{ name: 'Test', actions: [{ failed: true, output_url: outputUrl }] }] },
      },
      [outputUrl]: { body: [{ message: 'test failed\n' }] },
    },
    'test-token',
    circleJobArgs,
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(result.output, 'utf8'), '\nSTEP: Test\ntest failed\n');
});

test('reports when a CircleCI workflow does not contain the requested job', () => {
  const result = runLogs({ [workflowUrl]: { body: { items: [] } } }, '', circleJobArgs);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /CircleCI job UUID was not found in the workflow/);
  assert.equal(existsSync(result.output), false);
});
