#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { CONFIG_FILE } from './docsConfig.js';
import type { DocsConfig } from './docsConfig.js';

const args = process.argv.slice(2);
const separator = args.indexOf('--');

const { values, positionals } = parseArgs({
  args: separator < 0 ? args : args.slice(0, separator),
  allowPositionals: true,
  options: {
    mode: { type: 'string', default: 'docs' },
    watch: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

const [command, ...argv] = separator < 0 ? [] : args.slice(separator + 1);
const nextDev = command === 'next' && argv[0] === 'dev';
const usage = 'docs-kit generate [--mode docs|types] [--watch] [-- next dev]';

if (values.help) {
  process.stdout.write(`${usage}\n`);
  process.exit(0);
}

if (positionals.length !== 1 || positionals[0] !== 'generate') {
  throw new Error(usage);
}

if (values.mode !== 'docs' && values.mode !== 'types') {
  throw new Error(usage);
}

const mode = values.mode;

async function prepare() {
  const { generateDocsData } = await import('./generation/generateDocsData.js');

  const { default: config }: { default: DocsConfig } = await import(
    pathToFileURL(path.resolve(CONFIG_FILE)).href
  );

  return generateDocsData(config, {
    mode,
    watchMode: values.watch ? 'watch' : 'once',
    startup: nextDev ? 'progressive' : 'complete',
  });
}

async function run() {
  const pending = nextDev ? mkdtempSync(path.join(tmpdir(), 'docs-kit-')) : undefined;
  let watcher = pending ? undefined : await prepare();

  if (!command) {
    return;
  }

  const child = spawn(command, argv, {
    stdio: 'inherit',
    env: pending ? { ...process.env, DOCS_KIT_PENDING: pending } : process.env,
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => child.kill(signal));
  }

  if (pending) {
    const release = () => rmdirSync(pending);
    const stop = (code: number | null) => process.exit(code ?? 1);
    process.once('exit', release);
    child.once('exit', stop);

    try {
      watcher = await prepare();
    } catch (error) {
      child.kill();
      throw error;
    } finally {
      child.off('exit', stop);
      process.off('exit', release);
      release();
    }
  }

  child.once('exit', async (code) => {
    await watcher?.close();
    process.exitCode = code ?? 1;
  });
}

await run();
