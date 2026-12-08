import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';

const collector = fileURLToPath(new URL('./collect.mjs', import.meta.url));
const batchTitle = 'Resolve fixed workarounds';
const linkTitle = 'Remove workaround for ';
const issueTitle = 'Workarounds blocked on upstream';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'todo-fix-'));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  writeFileSync(
    join(cwd, 'gh'),
    `#!${process.execPath}
const args = process.argv.slice(2);
const data = JSON.parse(require('node:fs').readFileSync('github.json'));
if (args[0] === 'issue') {
  process.stdout.write(JSON.stringify(data.issues));
} else if (args[0] === 'api' && args.includes('--paginate')) {
  for (const page of data.pages) {
    process.stdout.write(JSON.stringify(page) + '\\n');
  }
} else {
  process.stdout.write(JSON.stringify(data.pages[0]));
}
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(cwd, 'fetch.mjs'),
    `globalThis.fetch = async (_url, { body }) => {
  const data = Object.fromEntries(
    [...JSON.parse(body).query.matchAll(/(i\\d+): repository/g)].map(([, alias]) => [
      alias, { issueOrPullRequest: {
        merged: true, mergedAt: '2026-01-01T00:00:00Z', url: 'https://github.com/acme/lib/pull/1',
      } },
    ]),
  );
  return Response.json({ data });
};`,
  );

  return (source, pages = [[]], issues = []) => {
    writeFileSync(join(cwd, 'source.js'), source);
    writeFileSync(join(cwd, 'github.json'), JSON.stringify({ pages, issues }));
    execFileSync('git', ['add', 'source.js'], { cwd });
    execFileSync(process.execPath, ['--import', './fetch.mjs', collector], {
      cwd,
      env: {
        PATH: `${cwd}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'acme/repo',
        BATCH_TITLE: batchTitle,
        LINK_TITLE: linkTitle,
        ISSUE_TITLE: issueTitle,
        MAX_LINK_PRS: '5',
        MAX_OPEN_LINK_PRS: '1',
        OUT_FILE: 'output.json',
      },
    });
    return JSON.parse(readFileSync(join(cwd, 'output.json'), 'utf8'));
  };
}

const source = [
  '// TODO: remove shim once upstream merges',
  '// https://github.com/acme/lib/pull/1',
  '',
  '// TODO: restore rendering when version 3 ships',
  '',
  '// Remove once https://github.com/acme/lib/pull/2 is fixed',
  '',
  '// Remove once https://github.com/acme/lib/pull/3 is fixed',
].join('\n');

const ids = (output) => output.candidates.map(({ key, hash }) => `${key}@${hash}`);
const declinedId = 'acme/lib#1@5f3fe6e1';
const editedId = 'acme/lib#2@d27a2225';
const blockedId = 'acme/lib#3@442085c2';
const batchId = 'condition:c86832be@c86832be';

test('sizes the first run and treats a linked TODO as one item', (t) => {
  const first = fixture(t)(source);
  assert.deepEqual(ids(first), [declinedId, editedId, blockedId, batchId]);
  assert.equal(first.linkSlots, 1);
});

test('honors declines and open PRs from later pages and keeps current blocked entries', (t) => {
  const run = fixture(t);
  const title = (key) => `[code-infra] ${linkTitle}${key}`;
  const pages = [
    [],
    [
      { number: 1, title: title('acme/lib#1'), state: 'CLOSED', body: `\`id: ${declinedId}\`` },
      { number: 2, title: title('acme/lib#2'), state: 'CLOSED', body: `\`id: ${editedId}\`` },
      { number: 3, title: title('acme/lib#99'), state: 'OPEN' },
      {
        number: 4,
        title: `[code-infra] ${batchTitle}`,
        state: 'OPEN',
        body: `- [x] \`id: ${batchId}\``,
      },
    ],
  ];
  const blocked = `- Waiting for a release. \`id: ${blockedId}\``;
  const issues = [
    {
      title: issueTitle,
      body: `## Blocked\n\n${blocked}\n- Old comment. \`id: ${editedId}\`\n\n## Not workarounds\n\nNone.`,
    },
  ];
  const editedSource = source.replace('pull/2 is fixed', 'pull/2 is released');
  const later = run(editedSource, pages, issues);
  assert.deepEqual(ids(later), ['acme/lib#2@4a52b6dc', blockedId]);
  assert.equal(later.linkSlots, 0);
  assert.equal(later.openPullRequest.number, 4);
  assert.deepEqual(later.previousBlocked, [blocked]);
  const editedTodo = run(
    editedSource.replace('upstream merges', 'upstream is released'),
    pages,
    issues,
  );
  assert.deepEqual(
    editedTodo.candidates.map(({ key }) => key),
    ['acme/lib#1', 'acme/lib#2', 'acme/lib#3'],
  );
});
