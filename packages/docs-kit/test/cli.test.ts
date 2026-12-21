import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rename, rm, symlink, watch, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, expect, it } from 'vitest';

const kit = path.resolve(import.meta.dirname, '..');
const pageOnly = '<nav><a href="/price">Pricing</a></nav>';
const withApi = '<nav><a href="/price">Pricing · formatPrice</a></nav>';

let cwd: string;
let child: ChildProcess;
let url = '';
let beforeGeneration: string | undefined;

const nav = async () => (await (await fetch(url)).text()).match(/<nav>.*?<\/nav>/)?.[0];

beforeAll(async () => {
  cwd = await mkdtemp(path.join(kit, '.test-cli-'));

  await cp(path.join(import.meta.dirname, 'site'), cwd, { recursive: true });
  await writeFile(path.join(cwd, 'package.json'), '{"private":true}');
  await mkdir(path.join(cwd, 'node_modules/@mui'), { recursive: true });
  await symlink(path.join(kit, 'build'), path.join(cwd, 'node_modules/@mui/internal-docs-kit'));
  await rename(path.join(cwd, 'docs-kit.config.mjs'), path.join(cwd, 'site.config.mjs'));
  await writeFile(
    path.join(cwd, 'docs-kit.config.mjs'),
    `import { existsSync } from 'node:fs';
     import { setTimeout } from 'node:timers/promises';
     import config from './site.config.mjs';
     while (!process.env.DOCS_KIT_PENDING && !existsSync('release')) {
       await setTimeout(50);
     }
     export default config;`,
  );

  child = spawn(
    process.execPath,
    [path.join(kit, 'build/cli.js'), 'generate', '--watch', '--', 'next', 'dev', '--port', '0'],
    {
      cwd,
      env: {
        ...process.env,
        PATH: path.join(kit, 'node_modules/.bin') + path.delimiter + process.env.PATH,
        NO_COLOR: '1',
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );

  for await (const line of createInterface({ input: child.stdout! })) {
    url = line.match(/http:\/\/localhost:\d+/)?.[0] ?? '';

    if (url) {
      break;
    }
  }

  beforeGeneration = await nav();

  const generated = watch(cwd, { recursive: true });
  await writeFile(path.join(cwd, 'release'), '');

  for await (const { filename } of generated) {
    if (filename?.includes('search.json') && existsSync(path.join(cwd, '.docs-kit/search.json'))) {
      break;
    }
  }
}, 90_000);

afterAll(async () => {
  const exited = once(child, 'exit');
  child.kill();
  await exited;
  await rm(cwd, { recursive: true, force: true });
});

it('serves page search results before generation finishes', () => {
  expect(beforeGeneration).toBe(pageOnly);
});

it('updates the page with API results once generation writes search data', async () => {
  await expect.poll(nav, { timeout: 3_000 }).toBe(withApi);
});
