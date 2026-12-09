import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import checkWorkflows from './cmdCheckWorkflows.mjs';

const CLI = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));
const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';

const PACKAGE = {
  packageManager: 'pnpm@12.26.0',
  engines: { node: '>=22.23.5', pnpm: '>=12.0.0' },
};

/**
 * @param {string} cwd
 * @param {string[]} [args]
 */
function run(cwd, args = []) {
  const [command] = String(checkWorkflows.command).split(' ');

  return spawnSync(process.execPath, [CLI, command, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

describe('check-workflows CLI', () => {
  it('checks tracked workflows, composite actions and CircleCI configuration', async () => {
    const cwd = await makeTempFiles({
      'package.json': JSON.stringify(PACKAGE),
      '.github/workflows/tool chain.yml': `uses: actions/checkout@${SHA} # v7.0.1`,
      '.github/actions/test/action.yaml': 'uses: actions/checkout@v7',
      '.circleci/config.yml': 'node-version: 22.23.3',
      'unrelated.yaml': 'uses: actions/checkout@v7',
    });

    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['add', '.'], { cwd });

    const result = run(cwd);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('.github/actions/test/action.yaml: Replace');
    expect(result.stderr).toContain('.circleci/config.yml: Use Node.js 22.23.5');
    expect(result.stderr).not.toContain('tool chain.yml:');
    expect(result.stderr).not.toContain('unrelated.yaml:');
  });

  it('checks explicit files outside a Git repository', async () => {
    const cwd = await makeTempFiles({
      'package.json': JSON.stringify(PACKAGE),
      'workflow.yaml': `uses: actions/checkout@${SHA} # v7.0.1`,
    });

    const result = run(cwd, ['workflow.yaml']);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
  });

  it('allows explicitly configured unreleased actions from another repository', async () => {
    const cwd = await makeTempFiles({
      'package.json': JSON.stringify(PACKAGE),
      'workflow.yaml': `uses: example/widgets/.github/actions/test@${SHA} # main`,
    });

    expect(run(cwd, ['workflow.yaml']).status).toBe(1);
    expect(
      run(cwd, ['workflow.yaml', '--unreleased-action-prefix', 'example/widgets/.github/actions/'])
        .status,
    ).toBe(0);
  });

  it('accepts a repository without tracked workflow files', async () => {
    const cwd = await makeTempFiles({ 'package.json': JSON.stringify(PACKAGE) });
    execFileSync('git', ['init', '-q'], { cwd });

    expect(run(cwd).status).toBe(0);
  });

  it.each([
    {
      pkg: { ...PACKAGE, packageManager: 'pnpm@latest' },
      message: 'Set packageManager to pnpm@<full version>',
    },
    {
      pkg: { ...PACKAGE, engines: { ...PACKAGE.engines, node: 'invalid' } },
      message: 'Declare engines.node',
    },
    {
      pkg: { ...PACKAGE, engines: { ...PACKAGE.engines, pnpm: '11.0.0' } },
      message: 'Set engines.pnpm to a range accepting 12.26.0',
    },
  ])('reports invalid toolchain metadata: $message', async ({ pkg, message }) => {
    const cwd = await makeTempFiles({
      'package.json': JSON.stringify(pkg),
      'workflow.yaml': `uses: actions/checkout@${SHA} # v7.0.1`,
    });

    const result = run(cwd, ['workflow.yaml']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });
});
