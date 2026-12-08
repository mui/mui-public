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
    process.stdout.write(require('node:child_process').execFileSync('jq', [
      '-c', args[args.indexOf('--jq') + 1],
    ], { input: JSON.stringify(page) }));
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
  const query = JSON.parse(body).query;
  for (const [, number] of query.matchAll(/number: (\\d+)/g)) {
    if (!/^[1-9]/.test(number) || Number(number) > 2147483647) {
      return Response.json({ errors: [{ message: 'Invalid issue number' }] });
    }
  }
  const data = Object.fromEntries(
    [...query.matchAll(/(i\\d+): repository/g)].map(([, alias]) => [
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

function restPr(number, title, state, body = '', login = 'code-infra-auditor[bot]') {
  return {
    number,
    title,
    state: state === 'merged' ? 'closed' : state,
    body,
    user: { login },
    head: { ref: 'batch-branch' },
    merged_at: state === 'merged' ? '2026-01-01T00:00:00Z' : null,
  };
}

test('honors declines and open PRs from later pages and keeps current blocked entries', (t) => {
  const run = fixture(t);
  const title = (key) => `[code-infra] ${linkTitle}${key}`;
  const body = `Reviewer notes.\n\n- [ ] \`id: ${batchId}\` Keep this until the migration ships.`;
  const pages = [
    [
      restPr(5, title('acme/lib#3'), 'open', '', 'reviewer'),
      restPr(6, title('acme/lib#3'), 'merged', `\`id: ${blockedId}\``),
    ],
    [
      restPr(1, title('acme/lib#1'), 'closed', `\`id: ${declinedId}\``),
      restPr(2, title('acme/lib#2'), 'closed', `\`id: ${editedId}\``),
      restPr(3, title('acme/lib#99'), 'open'),
      restPr(4, `[code-infra] ${batchTitle}`, 'open', body),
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
  assert.deepEqual(
    later.openLinkPullRequests.map(({ number }) => number),
    [3],
  );
  assert.equal(later.openPullRequest.number, 4);
  assert.equal(later.openPullRequest.body, body);
  assert.deepEqual(later.openPullRequest.items, [
    { key: 'condition:c86832be', hash: 'c86832be', checked: false },
  ]);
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

test('keeps an adjacent removal instruction separate from a TODO', (t) => {
  const output = fixture(t)(
    '// TODO: remove shim once v3 ships\n// Remove fallback once acme/lib#2 is fixed',
  );
  assert.deepEqual(
    output.candidates.map(({ kind }) => kind),
    ['link', 'condition'],
  );
  assert.equal(output.candidates[0].key, 'acme/lib#2');
});

test('honors a decline for an unmarked multiline removal instruction', (t) => {
  const run = fixture(t);
  const comment = '// Remove shim once upstream merges\n// https://github.com/acme/lib/pull/1';
  assert.deepEqual(ids(run(comment)), ['acme/lib#1@af27950b']);
  const declined = restPr(
    1,
    `[code-infra] ${linkTitle}acme/lib#1`,
    'closed',
    '`id: acme/lib#1@af27950b`',
  );
  assert.deepEqual(ids(run(comment, [[declined]])), []);
});

test('normalizes padded links and ignores numbers outside the GraphQL range', (t) => {
  const output = fixture(t)(
    '// See acme/lib#001, acme/lib#0, acme/lib#2147483648, and acme/lib#2147483647',
  );
  assert.deepEqual(
    output.candidates.map(({ key }) => key),
    ['acme/lib#1', 'acme/lib#2147483647'],
  );
});
