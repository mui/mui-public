import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makeTempDir } from '../utils/testUtils.mjs';

const cli = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));
const reason = 'ESLint/Prettier failed on files you changed. Fix these before finishing:\n';

/**
 * @param {string} cwd
 * @param {...string} args
 */
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}

/** @param {{ lintFails?: boolean, prettierFails?: boolean }} [options] */
async function setup({ lintFails = false, prettierFails = false } = {}) {
  const dir = await makeTempDir();
  const root = path.join(dir, 'repo');
  const bin = path.join(dir, 'bin');
  const log = path.join(dir, 'calls.jsonl');
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.mkdir(bin);
  await fs.writeFile(log, '');
  await fs.writeFile(
    path.join(bin, 'pnpm'),
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n');
if (args[1] === 'eslint' && ${lintFails}) {
  process.stderr.write('ESLint found a lint error.\\n');
  process.exitCode = 1;
}
if (args[1] === 'prettier' && ${prettierFails}) {
  process.stdout.write('Prettier found a formatting error.\\n');
  process.exitCode = 1;
}
`,
    { mode: 0o755 },
  );
  git(root, 'init', '-q', '--initial-branch=work');
  await fs.writeFile(path.join(root, '.gitignore'), 'ignored.js\n');
  await fs.writeFile(path.join(root, 'deleted.ts'), '');
  await fs.writeFile(path.join(root, 'tracked.ts'), 'before');
  git(root, 'add', '.');
  const commit = () =>
    git(
      root,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '-qm',
      'Fixture',
    );
  commit();

  return {
    root,
    bin,
    commit,
    /** @param {string} input @param {...string} args */
    run(input, ...args) {
      return spawnSync(process.execPath, [cli, 'agent-hook', 'stop-lint', ...args], {
        cwd: path.join(root, 'src'),
        env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
        encoding: 'utf8',
        input,
      });
    },
    async calls() {
      const lines = (await fs.readFile(log, 'utf8')).trim();
      return lines ? lines.split('\n').map((line) => JSON.parse(line)) : [];
    },
  };
}

describe('agent-hook stop-lint', { timeout: 30_000 }, () => {
  it('lints the sorted union of changed and untracked source files from the repository root', async () => {
    const repo = await setup();
    git(repo.root, 'update-ref', 'refs/remotes/origin/master', 'HEAD');
    await fs.writeFile(path.join(repo.root, 'committed.md'), 'new');
    git(repo.root, 'add', 'committed.md');
    repo.commit();
    await fs.writeFile(path.join(repo.root, 'tracked.ts'), 'changed');
    await fs.writeFile(path.join(repo.root, 'src', 'untracked\nname.cts'), 'new');
    await fs.writeFile(path.join(repo.root, '-option.js'), 'new');
    await fs.writeFile(path.join(repo.root, 'ignored.js'), 'ignored');
    await fs.writeFile(path.join(repo.root, 'data.json'), '{}');
    await fs.unlink(path.join(repo.root, 'deleted.ts'));
    git(repo.root, 'rm', '--cached', 'tracked.ts');
    const gitPath = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    await fs.writeFile(
      path.join(repo.bin, 'git'),
      `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const result = spawnSync(${JSON.stringify(gitPath)}, args);
if (result.error) throw result.error;
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
if (result.status === 0 && args[0] === 'ls-files') process.stdout.write('committed.md\\0');
process.exitCode = result.status ?? 1;
`,
      { mode: 0o755 },
    );

    expect(repo.run('{}')).toMatchObject({ status: 0, stdout: '', stderr: '' });
    const root = await fs.realpath(repo.root);
    expect(await repo.calls()).toEqual([
      {
        cwd: root,
        args: [
          'exec',
          'eslint',
          '--max-warnings',
          '0',
          '--no-warn-ignored',
          '--',
          '-option.js',
          'committed.md',
          'src/untracked\nname.cts',
          'tracked.ts',
        ],
      },
      {
        cwd: root,
        args: [
          'exec',
          'prettier',
          '--check',
          '--ignore-unknown',
          '--',
          '-option.js',
          'committed.md',
          'src/untracked\nname.cts',
          'tracked.ts',
        ],
      },
    ]);
  });

  it('falls back to HEAD without the remote ref and accepts empty stdin', async () => {
    const repo = await setup();
    await fs.writeFile(path.join(repo.root, 'committed.md'), 'new');
    git(repo.root, 'add', 'committed.md');
    repo.commit();
    await fs.writeFile(path.join(repo.root, 'tracked.ts'), 'changed');
    expect(repo.run('')).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect((await repo.calls()).map(({ args }) => args.slice(args.indexOf('--') + 1))).toEqual([
      ['tracked.ts'],
      ['tracked.ts'],
    ]);
  });

  it('compares to the merge base with origin/main when requested', async () => {
    const repo = await setup();
    await fs.writeFile(path.join(repo.root, 'committed.md'), 'new');
    git(repo.root, 'add', 'committed.md');
    repo.commit();
    const remote = git(
      repo.root,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit-tree',
      'HEAD^{tree}',
      '-p',
      'HEAD^',
      '-m',
      'Diverged remote with the same tree',
    );
    git(repo.root, 'update-ref', 'refs/remotes/origin/main', remote);
    git(repo.root, 'update-ref', 'refs/remotes/origin/master', 'HEAD');
    expect(repo.run('{}', '--base-branch', 'main')).toMatchObject({
      status: 0,
      stdout: '',
      stderr: '',
    });
    expect((await repo.calls()).map(({ args }) => args.at(-1))).toEqual([
      'committed.md',
      'committed.md',
    ]);
  });

  it('prints both failures as a Claude block and exits successfully', async () => {
    const repo = await setup({ lintFails: true, prettierFails: true });
    await fs.writeFile(path.join(repo.root, 'new.js'), '');
    const result = repo.run('{}');
    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toEqual({
      decision: 'block',
      reason: `${reason}ESLint found a lint error.\nPrettier found a formatting error.`,
    });
  });

  it('runs neither checker when all changes are ignored or outside the supported extensions', async () => {
    const repo = await setup({ lintFails: true, prettierFails: true });
    await fs.writeFile(path.join(repo.root, 'ignored.js'), '');
    await fs.writeFile(path.join(repo.root, 'data.json'), '{}');
    expect(repo.run('{}')).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(await repo.calls()).toEqual([]);
  });

  it.each([
    { format: 'claude', decision: 'block', retry: 'stop_hook_active' },
    { format: 'codex', decision: 'block', retry: 'stop_hook_active' },
    { format: 'antigravity', decision: 'continue', retry: 'continuationActive' },
    { format: 'antigravity', decision: 'continue', retry: 'continuation_active' },
  ])(
    'reports a Prettier failure for $format and skips lint when $retry is true',
    async ({ format, decision, retry }) => {
      const repo = await setup({ prettierFails: true });
      await fs.writeFile(path.join(repo.root, 'new.js'), '');
      const result = repo.run(JSON.stringify({ [retry]: false }), '--format', format);
      expect(result).toMatchObject({ status: 0, stderr: '' });
      expect(JSON.parse(result.stdout)).toEqual({
        decision,
        reason: `${reason}Prettier found a formatting error.`,
      });

      await fs.rm(path.join(repo.root, '.git'), { recursive: true });
      expect(repo.run(JSON.stringify({ [retry]: true }), '--format', format)).toMatchObject({
        status: 0,
        stdout: '',
        stderr: '',
      });
    },
  );

  it('rejects an unknown format and names the valid formats', async () => {
    const repo = await setup();
    expect(repo.run('{}', '--format', 'unknown')).toMatchObject({
      status: 1,
      stdout: '',
      stderr: 'Unknown agent hook format "unknown". Valid formats: claude, codex, antigravity.\n',
    });
  });

  it.each(['{', 'null', '[]'])('rejects invalid hook input %s before linting', async (input) => {
    const repo = await setup();
    await fs.writeFile(path.join(repo.root, 'new.js'), '');
    expect(repo.run(input)).toMatchObject({
      status: 1,
      stdout: '',
      stderr: expect.stringMatching(/JSON|property name/),
    });
    expect(await repo.calls()).toEqual([]);
  });
});
