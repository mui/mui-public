import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('./collect.mjs', import.meta.url));
const PR_TITLE = '[code-infra] Remove workaround for ';

/** Stands in for the GitHub CLI: serves `gh.json` and answers unknown links like GitHub does. */
const FAKE_GH = `#!${process.execPath}
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pulls, links } = JSON.parse(readFileSync(join(__dirname, 'gh.json'), 'utf8'));
const [command, subcommand] = process.argv.slice(2);
if (command === 'pr') {
  console.log(JSON.stringify(pulls));
} else if (command === 'issue') {
  console.log('[]');
} else if (command === 'api' && subcommand === 'graphql') {
  const data = {};
  const errors = [];
  const fields = /(i\\d+): repository\\(owner: "(.+?)", name: "(.+?)"\\) \\{\\s+issueOrPullRequest\\(number: (\\d+)\\)/g;
  for (const [, alias, owner, repo, number] of process.argv.at(-1).matchAll(fields)) {
    const node = links[owner + '/' + repo + '#' + number];
    data[alias] = node ? { issueOrPullRequest: node } : null;
    if (!node) {
      errors.push({ type: 'NOT_FOUND', path: [alias] });
    }
  }
  console.log(JSON.stringify({ data, errors }));
  process.exitCode = errors.length > 0 ? 1 : 0;
} else {
  throw new Error('Unexpected gh call: ' + process.argv.slice(2).join(' '));
}
`;

const MERGED = {
  url: 'https://github.com/acme/lib/pull/17',
  title: 'Fix',
  state: 'MERGED',
  merged: true,
  mergedAt: '2026-01-02T00:00:00Z',
};
const OPEN = {
  url: 'https://github.com/acme/lib/pull/18',
  title: 'Other fix',
  state: 'OPEN',
  merged: false,
  mergedAt: null,
};

describe('collect', () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-fix-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function collect({ files, links = {}, openKeys = [] }) {
    const repo = join(root, 'repo');
    const bin = join(root, 'bin');
    const outFile = join(root, 'out.json');

    rmSync(repo, { recursive: true, force: true });
    mkdirSync(repo);
    mkdirSync(bin, { recursive: true });

    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), text);
    }

    const pulls = openKeys.map((key, index) => ({
      number: index + 1,
      title: `${PR_TITLE}${key}`,
      url: `https://github.com/mui/example/pull/${index + 1}`,
    }));
    writeFileSync(join(bin, 'gh.json'), JSON.stringify({ pulls, links }));
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);

    execFileSync('git', ['init', '--quiet'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync(process.execPath, [SCRIPT], {
      cwd: repo,
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        GITHUB_REPOSITORY: 'mui/example',
        PR_TITLE,
        ISSUE_TITLE: '[code-infra] Workarounds blocked on upstream',
        MAX_PRS: '5',
        MAX_OPEN_PRS: '10',
        OUT_FILE: outFile,
      },
    });

    return JSON.parse(readFileSync(outFile, 'utf8'));
  }

  const filesOf = ({ candidates }) =>
    candidates.map(({ comments }) => comments.map(({ file }) => file).sort()).sort();

  it.each([
    '// TODO: remove fallback once Node 24 is required (see acme/lib#42)',
    '// TODO: remove fallback once Node 24 is required, see https://github.com/acme/lib/issues/42',
    '// Remove this fallback once Node 24 is required (background: acme/lib#42)',
    '// TODO: remove fallback once Node 24 is required (see\n// acme/lib#42)',
  ])('offers a condition whose supporting link is unresolved: %s', (comment) => {
    const { candidates } = collect({ files: { 'a.js': `${comment}\n` } });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      prerequisite: 'assess',
      links: [{ key: 'acme/lib#42', state: 'unresolved' }],
      comments: [{ file: 'a.js', line: 1 }],
    });
  });

  it('keeps conditions that cite the same supporting link apart', () => {
    const output = collect({
      files: {
        'a.js': '// TODO: remove fallback once Node 24 is required (see acme/lib#42)\n',
        'b.js': '// TODO: remove shim once React 20 is required (see acme/lib#42)\n',
      },
    });

    expect(filesOf(output)).toEqual([['a.js'], ['b.js']]);
  });

  it('holds back a comment whose awaited link is still open', () => {
    const { candidates, skipped } = collect({
      files: { 'a.js': '// TODO: remove once acme/lib#18 is fixed\n' },
      links: { 'acme/lib#18': OPEN },
    });

    expect(candidates).toEqual([]);
    expect(skipped.open).toBe(1);
  });

  it('holds back a workaround that only names its link, even when introduced by "see"', () => {
    const { candidates, skipped } = collect({
      files: { 'a.js': '// Workaround for a Safari bug, see acme/lib#18\n' },
      links: { 'acme/lib#18': OPEN },
    });

    expect(candidates).toEqual([]);
    expect(skipped.open).toBe(1);
  });

  it('offers joint prerequisites as one item only once every link is done', () => {
    const files = { 'a.js': '// Remove this shim once acme/lib#17 and acme/lib#18 are fixed\n' };

    const waiting = collect({ files, links: { 'acme/lib#17': MERGED, 'acme/lib#18': OPEN } });
    expect(waiting.candidates).toEqual([]);
    expect(waiting.skipped.open).toBe(1);

    const ready = collect({ files, links: { 'acme/lib#17': MERGED, 'acme/lib#18': MERGED } });
    expect(filesOf(ready)).toEqual([['a.js']]);
    expect(ready.candidates[0].links.map(({ key }) => key)).toEqual(['acme/lib#17', 'acme/lib#18']);
  });

  it('only suppresses the condition an open pull request covers', () => {
    const files = {
      'dashboard.js': '// TODO: remove once we enable react-compiler in dashboard\n',
      'docs.js': '// TODO: remove once we enable react-compiler in docs\n',
    };
    const first = collect({ files });
    expect(filesOf(first)).toEqual([['dashboard.js'], ['docs.js']]);

    const docs = first.candidates.find(({ comments }) => comments[0].file === 'docs.js');
    const second = collect({ files, openKeys: [docs.key] });

    expect(filesOf(second)).toEqual([['dashboard.js']]);
    expect(second.skipped.inOpenPullRequest).toBe(1);
  });

  it('groups comments that wait on the same enablement', () => {
    const output = collect({
      files: {
        'a.js': '// TODO: remove once we enable eslint-plugin-foo.\n',
        'b.js': '// TODO: drop this after we enable eslint-plugin-foo, it reports the same\n',
        'c.js': '// TODO: once we enable eslint-plugin-foo, delete this rule\n',
      },
    });

    expect(filesOf(output)).toEqual([['a.js', 'b.js', 'c.js']]);
  });
});
