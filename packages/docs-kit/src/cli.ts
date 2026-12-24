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
    check: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

const [command, ...argv] = separator < 0 ? [] : args.slice(separator + 1);
const nextDev = command === 'next' && argv[0] === 'dev';

const usage = `docs-kit generate [--mode docs|types] [--watch] [-- next dev]
docs-kit generate --check
docs-kit prepare [--mode docs|types]`;

if (values.help) {
  process.stdout.write(`${usage}\n`);
  process.exit(0);
}

const [task] = positionals;

if (positionals.length !== 1 || (task !== 'generate' && task !== 'prepare')) {
  throw new Error(usage);
}

const isOneShot = values.check || task === 'prepare';

if ((isOneShot && (values.watch || command)) || (values.check && task === 'prepare')) {
  throw new Error(usage);
}

if (values.mode !== 'docs' && values.mode !== 'types') {
  throw new Error(usage);
}

const mode = values.mode;

async function runTask() {
  const { checkDocsData, generateDocsData, prepareDocsData } =
    await import('./generation/generateDocsData.js');

  const { default: config }: { default: DocsConfig } = await import(
    pathToFileURL(path.resolve(CONFIG_FILE)).href
  );

  if (task === 'prepare') {
    await prepareDocsData(config, { mode });

    return undefined;
  }

  if (values.check) {
    await checkDocsData(config);

    return undefined;
  }

  return generateDocsData(config, {
    mode,
    watchMode: values.watch ? 'watch' : 'once',
  });
}

async function run() {
  const pending = nextDev ? mkdtempSync(path.join(tmpdir(), 'docs-kit-')) : undefined;
  let watcher = pending ? undefined : await runTask();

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
      watcher = await runTask();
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
