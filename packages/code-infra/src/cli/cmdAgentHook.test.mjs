import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));
const SOURCE_GLOB = 'src/**/*.{ts,tsx}';
const ERROR_CODES = 'errors.json';

/** @type {string} */
let directory;

/** @param {...string} args */
function git(...args) {
  return execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
}

function source(code = "throw new Error('New message');") {
  writeFileSync(path.join(directory, 'src/index.ts'), code);
}

/**
 * @param {object | string} [input]
 * @param {string[]} [options]
 */
function hook(input = {}, options = []) {
  return spawnSync(
    process.execPath,
    [
      CLI,
      'agent-hook',
      'extract-error-codes',
      '--error-codes-path',
      ERROR_CODES,
      '--source-glob',
      SOURCE_GLOB,
      ...options,
    ],
    {
      cwd: directory,
      input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8',
    },
  );
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'mui-agent-hook-'));
  mkdirSync(path.join(directory, 'src'));
  source('export const value = 1;');
  writeFileSync(path.join(directory, ERROR_CODES), '{}\n');
  git('init', '-q');
  git('add', '.');
  git(
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Initialize fixture',
  );
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe('extract-error-codes Stop hook', () => {
  it.each([
    [{ hook_event_name: 'Stop', stop_hook_active: false }, 'block'],
    [{ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }, 'continue'],
  ])('extracts changed messages and continues once for %j', (input, decision) => {
    source();
    const result = hook(input);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({
      decision,
      reason: expect.stringContaining(ERROR_CODES),
    });
    expect(JSON.parse(readFileSync(path.join(directory, ERROR_CODES), 'utf8'))).toEqual({
      1: 'New message',
    });
    expect(hook(input).stdout).toBe('');
  });

  it.each([
    { stop_hook_active: true },
    { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: true },
    { hookEventName: 'Stop', terminationReason: 'USER_CANCEL' },
    { hookEventName: 'Stop', terminationReason: 'ERROR' },
    { hookEventName: 'Stop' },
  ])('skips recursion and unfinished turns for %j', (input) => {
    source();
    const result = hook(input);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(readFileSync(path.join(directory, ERROR_CODES), 'utf8')).toBe('{}\n');
  });

  it('does nothing without uncommitted source changes', () => {
    source();
    git('add', '.');
    git(
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'Add message',
    );
    writeFileSync(path.join(directory, 'notes.md'), 'Unrelated change');

    expect(hook().stdout).toBe('');
    expect(readFileSync(path.join(directory, ERROR_CODES), 'utf8')).toBe('{}\n');
  });

  it.each(['staged', 'untracked'])('handles %s sources', (state) => {
    if (state === 'untracked') {
      writeFileSync(path.join(directory, 'src/new.ts'), "throw new Error('New message');");
    } else {
      source();
      git('add', '.');
    }

    expect(JSON.parse(hook().stdout).decision).toBe('block');
  });

  it('honors the source glob when extracting', () => {
    source();
    writeFileSync(path.join(directory, 'outside.ts'), "throw new Error('Excluded message');");

    expect(hook().status).toBe(0);
    expect(JSON.parse(readFileSync(path.join(directory, ERROR_CODES), 'utf8'))).toEqual({
      1: 'New message',
    });
  });

  it('exits silently when extraction fails', () => {
    source('this is invalid TypeScript {');
    const result = hook();

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
    expect(readFileSync(path.join(directory, ERROR_CODES), 'utf8')).toBe('{}\n');
  });

  it('exits silently on malformed input', () => {
    const result = hook('{');

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('supports opt-in annotations', () => {
    source("throw new Error('Not annotated');");

    expect(hook({}, ['--detection', 'opt-in']).stdout).toBe('');
    source("throw /* minify-error */ new Error('Annotated');");
    expect(JSON.parse(hook({}, ['--detection', 'opt-in']).stdout).decision).toBe('block');
    expect(JSON.parse(readFileSync(path.join(directory, ERROR_CODES), 'utf8'))).toEqual({
      1: 'Annotated',
    });
  });
});
