import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

function runCircleJob(context, responses, token = '') {
  const directory = mkdtempSync(join(import.meta.dirname, '.ci-logs-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(new URL('../scripts/', import.meta.url), directory, { recursive: true });
  const output = join(directory, 'job.log');
  const boundary = `
    const responses = ${JSON.stringify(responses)};
    globalThis.fetch = async (url, options) => {
      const response = responses[url];
      if (!response || (options.headers?.['Circle-Token'] ?? '') !== (response.token ?? '')) {
        throw new Error('Unexpected provider request');
      }
      return Response.json(response.body ?? null, { status: response.status ?? 200 });
    };
  `;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(boundary)}`,
      join(directory, 'ci-logs.mjs'),
      'circleci',
      'example/project',
      '123',
      output,
    ],
    { encoding: 'utf8', env: { CIRCLE_TOKEN: token } },
  );
  return { ...result, output };
}

const jobUrl = 'https://circleci.com/api/v1.1/project/github/example/project/123';
const outputUrl = 'https://logs.example.com/123';

test('authenticates the CircleCI job request and saves sanitized failed steps', (context) => {
  const result = runCircleJob(
    context,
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

test('fails when CircleCI provides no failed-step log content', (context) => {
  const result = runCircleJob(context, {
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

test('explains how to authenticate after CircleCI rejects an anonymous job request', (context) => {
  const result = runCircleJob(context, { [jobUrl]: { status: 404 } });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /HTTP 404.*CIRCLE_TOKEN/);
  assert.equal(existsSync(result.output), false);
});
