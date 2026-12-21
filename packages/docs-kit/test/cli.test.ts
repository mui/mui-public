import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { it, expect } from 'vitest';

it('serves page search results until generation adds the API', async ({ onTestFinished }) => {
  const kit = path.resolve(import.meta.dirname, '..');
  const cwd = await mkdtemp(path.join(kit, '.test-cli-'));
  onTestFinished(() => rm(cwd, { recursive: true, force: true }));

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

  const child = spawn(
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

  const exited = once(child, 'exit');
  onTestFinished(async () => {
    child.kill();
    await exited;
  });

  let url = '';

  for await (const line of createInterface({ input: child.stdout })) {
    url = line.match(/http:\/\/localhost:\d+/)?.[0] ?? '';

    if (url) {
      break;
    }
  }

  const nav = async () => (await (await fetch(url)).text()).match(/<nav>.*?<\/nav>/)?.[0];

  expect(await nav()).toBe('<nav><a href="/price">Pricing</a></nav>');

  await writeFile(path.join(cwd, 'release'), '');

  await expect
    .poll(nav, { timeout: 10_000 })
    .toBe('<nav><a href="/price">Pricing · formatPrice</a></nav>');
});
